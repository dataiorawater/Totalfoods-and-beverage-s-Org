import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  OnlineDeliveryDataset,
  OnlineDeliveryPhotoKey,
  OnlineDeliveryPhotoSlotResult,
  OnlineDeliveryPodRecord,
  OnlineDeliveryRecord,
  ResolvedOnlineDeliveryPhotos,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import { hasPermission } from '../services/permissions';
import { logAuditEvent } from '../services/auditLogger';
import {
  fetchOnlineDeliveryPodsFromSheet,
  loadLocalOnlineDeliveryPods,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveLocalOnlineDeliveryPods,
} from '../services/googleSheets';
import {
  DEFAULT_ONLINE_PHOTO_FOLDER_ID,
  DEFAULT_ONLINE_SPREADSHEET_ID,
  ONLINE_CHECKED_DONE,
  classifyOnlinePhotoValue,
  extractGoogleSheetId,
  fetchOnlineDeliveryFromSheet,
  formatOnlineDriverLabel,
  getCachedOnlineDeliveryPhotos,
  getOnlineDeliveryCache,
  parseGpsCoords,
  prefetchOnlineDeliveryPhotos,
  prefetchOnlineDeliveryPhotosBatch,
  preloadImageUrl,
  resolveOnlineDeliveryPhotos,
  resolveSinglePhotoSlotFallback,
  updateOnlineDeliveryCheckedStatus,
} from '../services/onlineDeliverySheet';
import { extractDriveFolderId } from '../services/googleDrive';
import { GOOGLE_APPS_SCRIPT_CODE } from '../data/gasScriptCode';
import { createCustomerTrackingLink } from '../utils/trackingLink';
import {
  Package,
  RefreshCw,
  Search,
  X,
  Phone,
  MapPin,
  Truck,
  CheckCircle2,
  Clock,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  Calendar,
  FileText,
  ChevronRight,
  ChevronLeft,
  RotateCcw,
  Camera,
  ImageOff,
  ZoomIn,
  Loader2,
  Link2,
} from 'lucide-react';

interface OnlineDeliveryViewProps {
  sheetsConfig: SheetsConfig;
  currentUser?: StaffUser;
  roleList?: RoleDefinition[];
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

type StatusCategory = 'completed' | 'postponed' | 'cancelled' | 'pending';

function classifyDeliveryStatus(rawStatus: string): {
  category: StatusCategory;
  label: string;
  textClass: string;
} {
  const s = String(rawStatus || '').trim();
  const lower = s.toLowerCase();

  if (!s) {
    return {
      category: 'pending',
      label: 'รอจัดส่ง',
      textClass: 'text-slate-600',
    };
  }
  if (
    s.includes('สำเร็จ') ||
    s.includes('ส่งแล้ว') ||
    s.includes('เรียบร้อย') ||
    lower.includes('complete') ||
    lower.includes('delivered') ||
    lower.includes('done')
  ) {
    return {
      category: 'completed',
      label: s,
      textClass: 'text-emerald-700',
    };
  }
  if (
    s.includes('เลื่อน') ||
    s.includes('ติดต่อไม่ได้') ||
    s.includes('ไม่รับสาย') ||
    lower.includes('postpone') ||
    lower.includes('delay') ||
    lower.includes('reschedule')
  ) {
    return {
      category: 'postponed',
      label: s,
      textClass: 'text-amber-700',
    };
  }
  if (s.includes('ยกเลิก') || s.includes('ตีกลับ') || lower.includes('cancel') || lower.includes('return')) {
    return {
      category: 'cancelled',
      label: s,
      textClass: 'text-rose-700',
    };
  }
  return {
    category: 'pending',
    label: s,
    textClass: 'text-blue-700',
  };
}

function formatLastFetchedThai(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const formatted = new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(d);
    return `${formatted} น.`;
  } catch {
    return '';
  }
}

function getChannelAccentClass(jobType: string): string {
  const lower = String(jobType || '').toLowerCase();
  if (lower.includes('shopee')) return 'text-orange-600';
  if (lower.includes('lazada')) return 'text-indigo-600';
  if (lower.includes('tiktok')) return 'text-slate-900';
  return 'text-blue-700';
}

export const OnlineDeliveryView: React.FC<OnlineDeliveryViewProps> = React.memo(
  ({ sheetsConfig, currentUser, roleList, onShowToast }) => {
    const canCheckOnlineDelivery = useMemo(
      () => !currentUser || hasPermission(currentUser, 'online_delivery:check', roleList),
      [currentUser, roleList]
    );
    const effectiveSpreadsheetId = useMemo(
      () => extractGoogleSheetId(sheetsConfig?.onlineSpreadsheetId) || DEFAULT_ONLINE_SPREADSHEET_ID,
      [sheetsConfig?.onlineSpreadsheetId]
    );
    const effectivePhotoFolderId = useMemo(
      () => extractDriveFolderId(sheetsConfig?.onlinePhotoFolderId) || DEFAULT_ONLINE_PHOTO_FOLDER_ID,
      [sheetsConfig?.onlinePhotoFolderId]
    );

    const [dataset, setDataset] = useState<OnlineDeliveryDataset | null>(() =>
      getOnlineDeliveryCache(effectiveSpreadsheetId)
    );
    const [isLoading, setIsLoading] = useState<boolean>(() => !getOnlineDeliveryCache(effectiveSpreadsheetId));
    const [error, setError] = useState<string | null>(null);

    // Filter state
    const [selectedTab, setSelectedTab] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [channelFilter, setChannelFilter] = useState<string>('all');
    const [statusFilter, setStatusFilter] = useState<string>('all');
    const [checkedFilter, setCheckedFilter] = useState<string>('all');
    const [driverFilter, setDriverFilter] = useState<string>('all');
    const [visibleCount, setVisibleCount] = useState<number>(40);

    // Detail modal & on-demand photo gallery state
    const [selectedRecord, setSelectedRecord] = useState<OnlineDeliveryRecord | null>(null);
    const [copiedJobId, setCopiedJobId] = useState<boolean>(false);
    const [resolvedPhotos, setResolvedPhotos] = useState<ResolvedOnlineDeliveryPhotos | null>(null);
    const [isLoadingPhotos, setIsLoadingPhotos] = useState<boolean>(false);
    const [lightboxKey, setLightboxKey] = useState<OnlineDeliveryPhotoKey | null>(null);
    const [lightboxHdLoaded, setLightboxHdLoaded] = useState<boolean>(false);
    const [failedImgKeys, setFailedImgKeys] = useState<Record<string, boolean>>({});
    const [loadedImgKeys, setLoadedImgKeys] = useState<Record<string, boolean>>({});
    const [fallbackLoadingKeys, setFallbackLoadingKeys] = useState<Record<string, boolean>>({});
    const [fallbackAttemptedKeys, setFallbackAttemptedKeys] = useState<Record<string, boolean>>({});
    const [copiedGasCode, setCopiedGasCode] = useState<boolean>(false);
    const [isUpdatingChecked, setIsUpdatingChecked] = useState<boolean>(false);
    const [checkedUpdateError, setCheckedUpdateError] = useState<{
      message: string;
      needsGasUpdate?: boolean;
    } | null>(null);

    const selectedRecordUidRef = useRef<string | null>(null);
    const hoverPrefetchTimerRef = useRef<number | null>(null);

    useEffect(() => {
      selectedRecordUidRef.current = selectedRecord?.uid || null;
    }, [selectedRecord]);

    useEffect(() => {
      return () => {
        if (hoverPrefetchTimerRef.current !== null) {
          window.clearTimeout(hoverPrefetchTimerRef.current);
        }
      };
    }, []);

    const loadOnlineData = useCallback(
      async (forceRefresh = false) => {
        setIsLoading(true);
        setError(null);
        try {
          const data = await fetchOnlineDeliveryFromSheet(
            effectiveSpreadsheetId,
            sheetsConfig?.gasUrl,
            { forceRefresh }
          );
          setDataset(data);
          const onlineOpsId = resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps');
          if (onlineOpsId) {
            fetchOnlineDeliveryPodsFromSheet(onlineOpsId)
              .then((remotePods) => {
                const merged = mergeOnlineDeliveryPods(remotePods, loadLocalOnlineDeliveryPods());
                setDriverPods(merged);
                saveLocalOnlineDeliveryPods(merged);
              })
              .catch(() => {
                // Keep cached local POD records if remote fetch fails
              });
          }
          if (forceRefresh && onShowToast) {
            const tabSummaryText = data.tabs
              .map((t) => `${t.name} ${t.rowCount.toLocaleString()}`)
              .join(' · ');
            onShowToast(
              'success',
              'อัปเดตข้อมูลงานออนไลน์แล้ว',
              `โหลดข้อมูลล่าสุด ${data.records.length.toLocaleString()} รายการ (${tabSummaryText})`
            );
          }
        } catch (err: any) {
          const msg = err?.message || 'ไม่สามารถโหลดข้อมูลการจัดส่งงานออนไลน์ได้';
          setError(msg);
          if (forceRefresh && onShowToast) {
            onShowToast('error', 'รีเฟรชข้อมูลไม่สำเร็จ', msg);
          }
        } finally {
          setIsLoading(false);
        }
      },
      [effectiveSpreadsheetId, sheetsConfig, onShowToast]
    );

    const [driverPods, setDriverPods] = useState<OnlineDeliveryPodRecord[]>(() =>
      loadLocalOnlineDeliveryPods()
    );

    const onlineOpsSpreadsheetId = useMemo(
      () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
      [sheetsConfig]
    );

    // Load Driver POD audit records from Online Ops Google Sheet on mount / spreadsheet change
    useEffect(() => {
      if (!onlineOpsSpreadsheetId) return;
      let cancelled = false;
      fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId)
        .then((remotePods) => {
          if (cancelled) return;
          const merged = mergeOnlineDeliveryPods(remotePods, loadLocalOnlineDeliveryPods());
          setDriverPods(merged);
          saveLocalOnlineDeliveryPods(merged);
        })
        .catch(() => {
          // ignore
        });
      return () => {
        cancelled = true;
      };
    }, [onlineOpsSpreadsheetId]);

    // Lazy-load ONLY when this view mounts (i.e. when user clicks into งานออนไลน์ -> ข้อมูลการจัดส่ง)
    // or when onlineSpreadsheetId changes in Settings
    useEffect(() => {
      const cached = getOnlineDeliveryCache(effectiveSpreadsheetId);
      if (cached) {
        setDataset(cached);
        setIsLoading(false);
        setError(null);
        return;
      }
      setDataset(null);
      loadOnlineData(false);
    }, [effectiveSpreadsheetId, loadOnlineData]);

    // Reset pagination when filters change
    useEffect(() => {
      setVisibleCount(40);
    }, [selectedTab, searchQuery, channelFilter, statusFilter, checkedFilter, driverFilter]);

    // Reset selectedTab if current tab no longer exists in loaded dataset
    useEffect(() => {
      if (
        selectedTab !== 'all' &&
        selectedTab !== 'Driver_POD' &&
        dataset &&
        !dataset.tabs.some((t) => t.name === selectedTab)
      ) {
        setSelectedTab('all');
      }
    }, [dataset, selectedTab]);

    // On-demand delivery photo resolver — runs ONLY when a specific record detail modal is opened
    const loadSelectedRecordPhotos = useCallback(
      async (record: OnlineDeliveryRecord, forceRefresh = false) => {
        const hasAnyPhotoValue =
          Boolean(record.photoReceipt?.trim()) ||
          Boolean(record.photoProduct?.trim()) ||
          Boolean(record.photoLocation?.trim());

        if (!hasAnyPhotoValue) {
          setResolvedPhotos(null);
          setIsLoadingPhotos(false);
          return;
        }

        if (!forceRefresh) {
          const cached = getCachedOnlineDeliveryPhotos(record, effectivePhotoFolderId);
          if (cached && !cached.needsGasUpdate && !cached.error) {
            setResolvedPhotos(cached);
            setIsLoadingPhotos(false);
            return;
          }
        }

        setIsLoadingPhotos(true);
        setFailedImgKeys({});
        setLoadedImgKeys({});
        setFallbackLoadingKeys({});
        setFallbackAttemptedKeys({});
        try {
          const result = await resolveOnlineDeliveryPhotos(record, {
            rootFolderId: effectivePhotoFolderId,
            gasUrl: sheetsConfig?.gasUrl,
            spreadsheetId: sheetsConfig?.spreadsheetId,
            forceRefresh,
          });
          setResolvedPhotos(result);
        } catch (err: any) {
          setResolvedPhotos({
            rootFolderId: effectivePhotoFolderId,
            receipt: {
              key: 'receipt',
              rawPath: record.photoReceipt,
              status: record.photoReceipt ? 'error' : 'empty',
              error: err?.message,
            },
            product: {
              key: 'product',
              rawPath: record.photoProduct,
              status: record.photoProduct ? 'error' : 'empty',
              error: err?.message,
            },
            location: {
              key: 'location',
              rawPath: record.photoLocation,
              status: record.photoLocation ? 'error' : 'empty',
              error: err?.message,
            },
            error: err?.message || 'ไม่สามารถโหลดรูปภาพได้',
            resolvedAt: new Date().toISOString(),
          });
        } finally {
          setIsLoadingPhotos(false);
        }
      },
      [effectivePhotoFolderId, sheetsConfig?.gasUrl, sheetsConfig?.spreadsheetId]
    );

    const selectedPhotoSig = selectedRecord
      ? `${selectedRecord.uid}::${selectedRecord.photoReceipt || ''}|${selectedRecord.photoProduct || ''}|${selectedRecord.photoLocation || ''}`
      : '';

    useEffect(() => {
      let cancelled = false;
      setLightboxKey(null);
      setLightboxHdLoaded(false);
      setFailedImgKeys({});
      setLoadedImgKeys({});
      setFallbackLoadingKeys({});
      setFallbackAttemptedKeys({});
      setCheckedUpdateError(null);
      setIsUpdatingChecked(false);

      if (!selectedRecord) {
        setResolvedPhotos(null);
        setIsLoadingPhotos(false);
        return;
      }

      const hasAnyPhotoValue =
        Boolean(selectedRecord.photoReceipt?.trim()) ||
        Boolean(selectedRecord.photoProduct?.trim()) ||
        Boolean(selectedRecord.photoLocation?.trim());

      if (!hasAnyPhotoValue) {
        setResolvedPhotos(null);
        setIsLoadingPhotos(false);
        return;
      }

      const cached = getCachedOnlineDeliveryPhotos(selectedRecord, effectivePhotoFolderId);
      if (cached && !cached.needsGasUpdate && !cached.error) {
        setResolvedPhotos(cached);
        setIsLoadingPhotos(false);
        return;
      }

      setResolvedPhotos(null);
      setIsLoadingPhotos(true);
      resolveOnlineDeliveryPhotos(selectedRecord, {
        rootFolderId: effectivePhotoFolderId,
        gasUrl: sheetsConfig?.gasUrl,
        spreadsheetId: sheetsConfig?.spreadsheetId,
      })
        .then((res) => {
          if (!cancelled) {
            setResolvedPhotos(res);
          }
        })
        .catch((err: any) => {
          if (!cancelled) {
            setResolvedPhotos({
              rootFolderId: effectivePhotoFolderId,
              receipt: {
                key: 'receipt',
                rawPath: selectedRecord.photoReceipt,
                status: selectedRecord.photoReceipt ? 'error' : 'empty',
                error: err?.message,
              },
              product: {
                key: 'product',
                rawPath: selectedRecord.photoProduct,
                status: selectedRecord.photoProduct ? 'error' : 'empty',
                error: err?.message,
              },
              location: {
                key: 'location',
                rawPath: selectedRecord.photoLocation,
                status: selectedRecord.photoLocation ? 'error' : 'empty',
                error: err?.message,
              },
              error: err?.message || 'ไม่สามารถโหลดรูปภาพได้',
              resolvedAt: new Date().toISOString(),
            });
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoadingPhotos(false);
          }
        });

      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedPhotoSig, effectivePhotoFolderId, sheetsConfig?.gasUrl, sheetsConfig?.spreadsheetId]);

    const photoSlotDefs: Array<{
      key: OnlineDeliveryPhotoKey;
      label: string;
      rawValue: string;
    }> = useMemo(() => {
      if (!selectedRecord) return [];
      return [
        { key: 'receipt', label: 'รูปใบเสร็จ', rawValue: selectedRecord.photoReceipt || '' },
        { key: 'product', label: 'รูปสินค้า', rawValue: selectedRecord.photoProduct || '' },
        { key: 'location', label: 'รูปสถานที่จัดส่ง', rawValue: selectedRecord.photoLocation || '' },
      ];
    }, [selectedRecord]);

    const getSlotPreviewSrc = useCallback(
      (slot?: OnlineDeliveryPhotoSlotResult | null): string => {
        if (!slot) return '';
        if (slot.dataUrl) return slot.dataUrl;
        if (slot.previewUrl) return slot.previewUrl;
        if (slot.thumbnailUrl) return slot.thumbnailUrl;
        return '';
      },
      []
    );

    const getSlotFullSrc = useCallback(
      (slot?: OnlineDeliveryPhotoSlotResult | null): string => {
        if (!slot) return '';
        if (slot.dataUrl) return slot.dataUrl;
        if (slot.fullUrl) return slot.fullUrl;
        if (slot.thumbnailUrl) return slot.thumbnailUrl;
        if (slot.previewUrl) return slot.previewUrl;
        return '';
      },
      []
    );

    const viewablePhotoSlots = useMemo(() => {
      if (!resolvedPhotos) return [];
      return photoSlotDefs
        .map((def) => {
          const slot = resolvedPhotos[def.key];
          const previewSrc = getSlotPreviewSrc(slot);
          const fullSrc = getSlotFullSrc(slot);
          return { ...def, slot, src: fullSrc || previewSrc, previewSrc, fullSrc };
        })
        .filter((item) => Boolean(item.previewSrc || item.fullSrc) && !failedImgKeys[item.key]);
    }, [resolvedPhotos, photoSlotDefs, getSlotPreviewSrc, getSlotFullSrc, failedImgKeys]);

    // Reset HD progressive state when switching Lightbox photo & preload sibling HD images
    useEffect(() => {
      setLightboxHdLoaded(false);
      if (!lightboxKey || viewablePhotoSlots.length === 0) return;
      const idx = viewablePhotoSlots.findIndex((p) => p.key === lightboxKey);
      if (idx === -1) return;
      const current = viewablePhotoSlots[idx];
      if (current.fullSrc) preloadImageUrl(current.fullSrc);
      if (viewablePhotoSlots.length > 1) {
        const nextItem = viewablePhotoSlots[(idx + 1) % viewablePhotoSlots.length];
        const prevItem = viewablePhotoSlots[(idx - 1 + viewablePhotoSlots.length) % viewablePhotoSlots.length];
        if (nextItem?.fullSrc) preloadImageUrl(nextItem.fullSrc);
        if (prevItem?.fullSrc) preloadImageUrl(prevItem.fullSrc);
      }
    }, [lightboxKey, selectedRecord?.uid, viewablePhotoSlots]);

    const handleSlotImageError = useCallback(
      async (slotKey: OnlineDeliveryPhotoKey, slot?: OnlineDeliveryPhotoSlotResult | null) => {
        if (!selectedRecord || !slot) {
          setFailedImgKeys((prev) => ({ ...prev, [slotKey]: true }));
          return;
        }
        // Automatic single-slot Base64 fallback if Drive CDN thumbnail fails (e.g. private Drive file)
        if (
          slot.status === 'found' &&
          !slot.dataUrl &&
          !fallbackAttemptedKeys[slotKey] &&
          !fallbackLoadingKeys[slotKey]
        ) {
          const targetUid = selectedRecord.uid;
          setFallbackAttemptedKeys((prev) => ({ ...prev, [slotKey]: true }));
          setFallbackLoadingKeys((prev) => ({ ...prev, [slotKey]: true }));
          try {
            const fallbackSlot = await resolveSinglePhotoSlotFallback(selectedRecord, slotKey, {
              rootFolderId: effectivePhotoFolderId,
              gasUrl: sheetsConfig?.gasUrl,
              spreadsheetId: sheetsConfig?.spreadsheetId,
            });
            if (selectedRecordUidRef.current !== targetUid) return;
            if (fallbackSlot?.dataUrl) {
              setResolvedPhotos((prev) =>
                prev
                  ? {
                      ...prev,
                      [slotKey]: { ...prev[slotKey], ...fallbackSlot },
                    }
                  : prev
              );
              setFailedImgKeys((prev) => ({ ...prev, [slotKey]: false }));
              return;
            }
          } catch {
            // Fall through to mark failed
          } finally {
            if (selectedRecordUidRef.current === targetUid) {
              setFallbackLoadingKeys((prev) => ({ ...prev, [slotKey]: false }));
            }
          }
        }
        setFailedImgKeys((prev) => ({ ...prev, [slotKey]: true }));
      },
      [
        selectedRecord,
        fallbackAttemptedKeys,
        fallbackLoadingKeys,
        effectivePhotoFolderId,
        sheetsConfig?.gasUrl,
        sheetsConfig?.spreadsheetId,
      ]
    );

    // Keyboard navigation for fullscreen lightbox
    useEffect(() => {
      if (!lightboxKey) return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setLightboxKey(null);
          return;
        }
        if (viewablePhotoSlots.length <= 1) return;
        const idx = viewablePhotoSlots.findIndex((p) => p.key === lightboxKey);
        if (idx === -1) return;
        if (e.key === 'ArrowRight') {
          setLightboxKey(viewablePhotoSlots[(idx + 1) % viewablePhotoSlots.length].key);
        } else if (e.key === 'ArrowLeft') {
          setLightboxKey(
            viewablePhotoSlots[(idx - 1 + viewablePhotoSlots.length) % viewablePhotoSlots.length].key
          );
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [lightboxKey, viewablePhotoSlots]);

    const handleCopyGasCode = async () => {
      try {
        await navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = GOOGLE_APPS_SCRIPT_CODE;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedGasCode(true);
      if (onShowToast) {
        onShowToast(
          'success',
          'คัดลอกโค้ด Apps Script (v6) แล้ว',
          'นำไปวางใน Code.gs แล้วกด Deploy เป็นเวอร์ชันใหม่ จากนั้นลองทำรายการอีกครั้ง'
        );
      }
      setTimeout(() => setCopiedGasCode(false), 2500);
    };

    const handleMarkAsChecked = async (record: OnlineDeliveryRecord) => {
      if (!canCheckOnlineDelivery) {
        if (onShowToast) {
          onShowToast('error', 'ไม่มีสิทธิ์ดำเนินการ', 'บัญชีของคุณไม่มีสิทธิ์กดยืนยัน "เช็คแล้ว" ในงานออนไลน์');
        }
        return;
      }
      if (record.sheetTab !== 'Completed_Jobs' || isUpdatingChecked) return;
      setIsUpdatingChecked(true);
      setCheckedUpdateError(null);

      try {
        const result = await updateOnlineDeliveryCheckedStatus(record, ONLINE_CHECKED_DONE, {
          spreadsheetId: effectiveSpreadsheetId,
          gasUrl: sheetsConfig?.gasUrl,
        });

        if (!result.success) {
          const errMsg = result.error || 'ไม่สามารถเปลี่ยนสถานะการตรวจสอบได้';
          setCheckedUpdateError({
            message: errMsg,
            needsGasUpdate: result.needsGasUpdate,
          });
          if (onShowToast) {
            onShowToast('error', 'บันทึกสถานะไม่สำเร็จ', errMsg);
          }
          return;
        }

        const nextRowNumber = result.updatedRowIndex || record.rowNumber;
        const nextChecked = result.checkedStatus || ONLINE_CHECKED_DONE;

        setDataset((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            records: prev.records.map((item) =>
              item.uid === record.uid
                ? { ...item, checkedStatus: nextChecked, rowNumber: nextRowNumber }
                : item
            ),
          };
        });

        setSelectedRecord((prev) =>
          prev && prev.uid === record.uid
            ? { ...prev, checkedStatus: nextChecked, rowNumber: nextRowNumber }
            : prev
        );

        if (onShowToast) {
          onShowToast(
            'success',
            'อัปเดตสถานะเป็น "เช็คแล้ว" สำเร็จ',
            `บันทึกคอลัมน์ Checked ของงาน ${record.jobId} ในชีท Completed_Jobs เรียบร้อยแล้ว`
          );
        }
        logAuditEvent({
          module: 'online',
          action: 'STATUS_CHANGE',
          entityType: 'online_delivery',
          entityId: record.jobId,
          entityLabel: `${record.jobId} · ${record.customerName || '-'}`,
          summary: `ยืนยันตรวจสอบงานจัดส่งออนไลน์ ${record.jobId} เป็น "เช็คแล้ว"`,
          changes: {
            status: { before: record.checkedStatus || 'รอเช็ค', after: nextChecked },
          },
          source: 'OnlineDeliveryView',
        });
      } finally {
        setIsUpdatingChecked(false);
      }
    };

    // Convert Driver POD records (OnlineDeliveryPOD) into OnlineDeliveryRecord shape for unified inspection
    const driverPodDeliveryRecords = useMemo<OnlineDeliveryRecord[]>(() => {
      return driverPods.map((pod, idx) => ({
        uid: `Driver_POD__${pod.id}__${idx}`,
        sheetTab: 'Driver_POD',
        rowNumber: pod.sheetsRowIndex || idx + 2,
        jobId: pod.orderNumber,
        jobType: pod.platform || 'ออนไลน์',
        customerName: pod.recipientName || '-',
        customerPhone: pod.phone || '',
        deliveryAddress: pod.address || '',
        district: pod.district || pod.postalCode || '',
        customerNote: pod.customerNote || '',
        sku: pod.skuSummary || '',
        qty350ml: pod.qty350ml || 0,
        qty600ml: pod.qty600ml || 0,
        qty1500ml: pod.qty1500ml || 0,
        totalQty:
          pod.totalPacks || (pod.qty350ml || 0) + (pod.qty600ml || 0) + (pod.qty1500ml || 0),
        purchaseDateRaw: pod.planDate || '',
        purchaseDateDisplay: pod.planDate || '',
        driver: pod.vehiclePlate || pod.driverName || '',
        driverName: pod.driverName || '',
        driverPhone: pod.driverPhone || '',
        status: pod.statusLabel || (pod.status === 'completed' ? 'จัดส่งสำเร็จ' : pod.status === 'cancelled' ? 'ยกเลิก' : 'เลื่อนส่ง'),
        driverNote: pod.driverNote || '',
        deliveredTimeDisplay: [pod.deliveredDateDisplay, pod.deliveredTimeDisplay]
          .filter(Boolean)
          .join(' '),
        deliveredDateDisplay: pod.deliveredDateDisplay || '',
        deliveredDateIso: pod.planDate || '',
        deliveryLocation: pod.locationText || '',
        photoReceipt: pod.photoReceiptUrl || '',
        photoProduct: pod.photoProductUrl || '',
        photoLocation: pod.photoLocationUrl || '',
        checkedStatus: pod.syncedCompletedJobs ? 'ซิงก์แล้ว' : '',
      }));
    }, [driverPods]);

    const sheetRecords = dataset?.records || [];

    // Deduplicate: in 'all' view include non-duplicated Driver_POD logs (postponed/cancelled/unsynced)
    const allRecords = useMemo(() => {
      const completedJobIds = new Set(
        sheetRecords
          .filter((r) => r.sheetTab === 'Completed_Jobs')
          .map((r) => String(r.jobId || '').trim().toUpperCase())
      );
      const extraPods = driverPodDeliveryRecords.filter(
        (p) => !completedJobIds.has(String(p.jobId || '').trim().toUpperCase())
      );
      return [...extraPods, ...sheetRecords];
    }, [sheetRecords, driverPodDeliveryRecords]);

    const tabs = useMemo(() => {
      const base = dataset?.tabs || [];
      if (driverPodDeliveryRecords.length === 0) return base;
      return [
        ...base,
        { name: 'Driver_POD', rowCount: driverPodDeliveryRecords.length },
      ];
    }, [dataset?.tabs, driverPodDeliveryRecords.length]);

    // Dynamic filter options derived from loaded sheet records
    const distinctChannels = useMemo(() => {
      const set = new Set<string>();
      allRecords.forEach((r) => {
        if (r.jobType) set.add(r.jobType);
      });
      return Array.from(set).sort();
    }, [allRecords]);

    const distinctDrivers = useMemo(() => {
      const map = new Map<string, string>();
      allRecords.forEach((r) => {
        if (!r.driver) return;
        const existingName = map.get(r.driver);
        if (existingName === undefined || (!existingName && r.driverName)) {
          map.set(r.driver, r.driverName || '');
        }
      });
      return Array.from(map.entries())
        .map(([plate, name]) => ({
          plate,
          name,
          label: formatOnlineDriverLabel(plate, name),
        }))
        .sort((a, b) => a.plate.localeCompare(b.plate, 'th'));
    }, [allRecords]);

    const distinctChecked = useMemo(() => {
      const set = new Set<string>();
      allRecords.forEach((r) => {
        if (r.checkedStatus) set.add(r.checkedStatus);
      });
      return Array.from(set).sort();
    }, [allRecords]);

    // Scoped records by tab first
    const tabScopedRecords = useMemo(() => {
      if (selectedTab === 'all') return allRecords;
      if (selectedTab === 'Driver_POD') return driverPodDeliveryRecords;
      return sheetRecords.filter((r) => r.sheetTab === selectedTab);
    }, [allRecords, driverPodDeliveryRecords, sheetRecords, selectedTab]);

    // Full filtered records
    const filteredRecords = useMemo(() => {
      const q = searchQuery.trim().toLowerCase();
      return tabScopedRecords.filter((r) => {
        if (channelFilter !== 'all' && r.jobType !== channelFilter) return false;
        if (driverFilter !== 'all' && r.driver !== driverFilter) return false;
        if (checkedFilter !== 'all') {
          if (checkedFilter === '__empty__') {
            if (r.checkedStatus) return false;
          } else if (r.checkedStatus !== checkedFilter) {
            return false;
          }
        }
        if (statusFilter !== 'all') {
          const { category } = classifyDeliveryStatus(r.status);
          if (category !== statusFilter) return false;
        }
        if (q) {
          const hay = [
            r.jobId,
            r.jobType,
            r.customerName,
            r.customerPhone,
            r.deliveryAddress,
            r.district,
            r.sku,
            r.driver,
            r.driverName,
            r.driverPhone,
            r.status,
            r.driverNote,
            r.customerNote,
            r.sheetTab,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }, [tabScopedRecords, channelFilter, driverFilter, checkedFilter, statusFilter, searchQuery]);

    // KPI summaries computed from filtered records
    const kpi = useMemo(() => {
      let completed = 0;
      let postponed = 0;
      let pending = 0;
      let cancelled = 0;
      let qty350 = 0;
      let qty600 = 0;
      let qty1500 = 0;

      for (const r of filteredRecords) {
        const { category } = classifyDeliveryStatus(r.status);
        if (category === 'completed') completed++;
        else if (category === 'postponed') postponed++;
        else if (category === 'cancelled') cancelled++;
        else pending++;

        qty350 += r.qty350ml;
        qty600 += r.qty600ml;
        qty1500 += r.qty1500ml;
      }

      return {
        total: filteredRecords.length,
        completed,
        postponed,
        pending,
        cancelled,
        qty350,
        qty600,
        qty1500,
        totalPacks: qty350 + qty600 + qty1500,
      };
    }, [filteredRecords]);

    const hasActiveFilters =
      selectedTab !== 'all' ||
      searchQuery.trim() !== '' ||
      channelFilter !== 'all' ||
      statusFilter !== 'all' ||
      checkedFilter !== 'all' ||
      driverFilter !== 'all';

    const handleResetFilters = () => {
      setSelectedTab('all');
      setSearchQuery('');
      setChannelFilter('all');
      setStatusFilter('all');
      setCheckedFilter('all');
      setDriverFilter('all');
    };

    const handleCopyJobId = async (jobId: string) => {
      try {
        await navigator.clipboard.writeText(jobId);
        setCopiedJobId(true);
        setTimeout(() => setCopiedJobId(false), 1800);
      } catch {
        // fallback ignore
      }
    };

    const handleCopyTrackingLink = async (rec: OnlineDeliveryRecord) => {
      if (!rec?.jobId || typeof window === 'undefined') return;
      try {
        const link = await createCustomerTrackingLink({
          orderNumber: rec.jobId,
          phone: rec.customerPhone,
          baseUrl: sheetsConfig?.publicTrackingBaseUrl,
        });
        await navigator.clipboard.writeText(link.url);
        const modeHint = link.isSigned
          ? 'ลูกค้ากดเปิดดูสถานะได้ทันทีไม่ต้องกรอกเบอร์'
          : 'ลูกค้ายืนยันด้วยเบอร์โทร 4 ตัวท้าย';
        const domainHint = link.isPrivatePreview
          ? ' (แนะนำตั้งค่าโดเมนสาธารณะในเมนูตั้งค่าก่อนส่งลูกค้า)'
          : '';
        onShowToast?.(
          'success',
          link.isSigned ? 'คัดลอกลิงก์ติดตาม 1-Click แล้ว' : 'คัดลอกลิงก์ติดตามพัสดุแล้ว',
          `เลขที่ ${rec.jobId} · ${modeHint}${domainHint}`
        );
      } catch {
        // fallback ignore
      }
    };

    const visibleRecords = useMemo(
      () => filteredRecords.slice(0, visibleCount),
      [filteredRecords, visibleCount]
    );

    const recordHasDrivePhoto = useCallback((rec: OnlineDeliveryRecord): boolean => {
      return (
        classifyOnlinePhotoValue(rec.photoReceipt) === 'drive_path' ||
        classifyOnlinePhotoValue(rec.photoProduct) === 'drive_path' ||
        classifyOnlinePhotoValue(rec.photoLocation) === 'drive_path'
      );
    }, []);

    // Controlled Prefetch #1: Silent batch fileId warm-up for first 12 visible rows with Drive photos
    useEffect(() => {
      if (isLoading || !dataset || visibleRecords.length === 0) return;
      const targets = visibleRecords.filter(recordHasDrivePhoto).slice(0, 12);
      if (targets.length === 0) return;

      const timer = window.setTimeout(() => {
        prefetchOnlineDeliveryPhotosBatch(targets, {
          rootFolderId: effectivePhotoFolderId,
          gasUrl: sheetsConfig?.gasUrl,
          spreadsheetId: sheetsConfig?.spreadsheetId,
          preloadTopCount: 3,
        });
      }, 250);

      return () => window.clearTimeout(timer);
    }, [
      isLoading,
      dataset,
      visibleRecords,
      recordHasDrivePhoto,
      effectivePhotoFolderId,
      sheetsConfig?.gasUrl,
      sheetsConfig?.spreadsheetId,
    ]);

    // Controlled Prefetch #2: Desktop row hover warm-up (120ms debounce)
    const handleRowHoverPrefetch = useCallback(
      (rec: OnlineDeliveryRecord) => {
        if (!recordHasDrivePhoto(rec)) return;
        if (hoverPrefetchTimerRef.current !== null) {
          window.clearTimeout(hoverPrefetchTimerRef.current);
        }
        hoverPrefetchTimerRef.current = window.setTimeout(() => {
          hoverPrefetchTimerRef.current = null;
          prefetchOnlineDeliveryPhotos(rec, {
            rootFolderId: effectivePhotoFolderId,
            gasUrl: sheetsConfig?.gasUrl,
            spreadsheetId: sheetsConfig?.spreadsheetId,
          });
        }, 120);
      },
      [recordHasDrivePhoto, effectivePhotoFolderId, sheetsConfig?.gasUrl, sheetsConfig?.spreadsheetId]
    );

    const handleRowHoverCancel = useCallback(() => {
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
        hoverPrefetchTimerRef.current = null;
      }
    }, []);

    // Controlled Prefetch #3: Next-2 & Prev-1 order queue warm-up while detail modal is open
    useEffect(() => {
      if (!selectedRecord) return;
      const idx = filteredRecords.findIndex((r) => r.uid === selectedRecord.uid);
      if (idx === -1) return;

      const neighborCandidates = [
        filteredRecords[idx + 1],
        filteredRecords[idx + 2],
        filteredRecords[idx - 1],
      ].filter((r): r is OnlineDeliveryRecord => Boolean(r && recordHasDrivePhoto(r)));

      if (neighborCandidates.length === 0) return;

      let cancelled = false;
      const timer = window.setTimeout(async () => {
        for (const neighbor of neighborCandidates) {
          if (cancelled) break;
          await prefetchOnlineDeliveryPhotos(neighbor, {
            rootFolderId: effectivePhotoFolderId,
            gasUrl: sheetsConfig?.gasUrl,
            spreadsheetId: sheetsConfig?.spreadsheetId,
          });
        }
      }, 250);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }, [
      selectedRecord,
      filteredRecords,
      recordHasDrivePhoto,
      effectivePhotoFolderId,
      sheetsConfig?.gasUrl,
      sheetsConfig?.spreadsheetId,
    ]);

    const lastUpdatedLabel = formatLastFetchedThai(dataset?.fetchedAt);

    return (
      <div id="online-delivery-root" className="space-y-4 sm:space-y-5 max-w-full overflow-hidden">
        {/* Page Header Card — unified Style 3 pattern matching Orders / Customers / Expenses / Dashboard */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
                ข้อมูลการจัดส่ง (งานออนไลน์)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums truncate">
                {isLoading && !dataset
                  ? 'กำลังโหลดข้อมูลแท็บ Jobs และ Completed_Jobs...'
                  : dataset
                  ? `แสดง ${filteredRecords.length.toLocaleString()} จาก ${allRecords.length.toLocaleString()} รายการ · แท็บ Jobs · Completed_Jobs${
                      lastUpdatedLabel ? ` · อัปเดต ${lastUpdatedLabel}` : ''
                    }`
                  : 'ยังไม่ได้โหลดข้อมูลจากแท็บ Jobs และ Completed_Jobs'}
              </p>
            </div>
          </div>

          <button
            id="btn-refresh-online-delivery"
            type="button"
            onClick={() => loadOnlineData(true)}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer shrink-0 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'กำลังโหลดข้อมูล...' : 'รีเฟรชข้อมูล'}</span>
          </button>
        </div>

        {/* Inline error banner when refresh fails but cached dataset exists */}
        {error && dataset && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm text-rose-800">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">ไม่สามารถรีเฟรชข้อมูลล่าสุดได้ (กำลังแสดงข้อมูลจากแคชเดิม)</p>
                <p className="text-xs text-rose-700 mt-0.5">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadOnlineData(true)}
              disabled={isLoading}
              className="px-3.5 py-2 text-xs font-semibold text-rose-700 bg-white border border-rose-200 hover:bg-rose-100 rounded-xl transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              ลองใหม่
            </button>
          </div>
        )}

        {/* Initial Full Loading Skeleton */}
        {isLoading && !dataset ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-2.5 animate-pulse"
                >
                  <div className="h-3 w-24 bg-slate-200 rounded" />
                  <div className="h-7 w-20 bg-slate-200 rounded" />
                  <div className="h-2.5 w-32 bg-slate-100 rounded" />
                </div>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-3 animate-pulse">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="h-9 flex-1 bg-slate-100 rounded-xl" />
                <div className="h-9 w-full sm:w-44 bg-slate-100 rounded-xl" />
              </div>
              <div className="pt-2 space-y-2.5">
                {[0, 1, 2, 3, 4, 5].map((r) => (
                  <div key={r} className="h-12 w-full bg-slate-100/80 rounded-xl" />
                ))}
              </div>
            </div>
          </div>
        ) : error && !dataset ? (
          /* Initial Error State */
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-6 sm:p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">
                ไม่สามารถเชื่อมต่อฐานข้อมูลงานออนไลน์ได้
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{error}</p>
              <p className="text-xs text-slate-400 pt-1">
                โปรดตรวจสอบว่าได้แชร์สิทธิ์ Google Sheet รหัส{' '}
                <span className="font-mono text-slate-600">{effectiveSpreadsheetId}</span>{' '}
                ให้บัญชีเจ้าของ Apps Script แล้ว
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadOnlineData(true)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>ลองเชื่อมต่อใหม่</span>
            </button>
          </div>
        ) : (
          <>
            {/* 4-Column Crisp KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 tabular-nums">
              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
                <p className="text-xs font-medium text-slate-500">รายการจัดส่ง</p>
                <p className="text-2xl font-bold text-[#0F172A] mt-1.5 leading-none">
                  {kpi.total.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-400 mt-2 truncate">
                  {selectedTab === 'all' ? 'รวมแท็บ Jobs · Completed_Jobs' : `เฉพาะแท็บ ${selectedTab}`}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
                <p className="text-xs font-medium text-slate-500">ส่งสำเร็จ</p>
                <p className="text-2xl font-bold text-emerald-700 mt-1.5 leading-none">
                  {kpi.completed.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-400 mt-2">
                  {kpi.total > 0 ? `${Math.round((kpi.completed / kpi.total) * 100)}% ของรายการที่แสดง` : '0%'}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
                <p className="text-xs font-medium text-slate-500">รอจัดส่ง / เลื่อนส่ง</p>
                <p className="text-2xl font-bold text-amber-600 mt-1.5 leading-none">
                  {(kpi.pending + kpi.postponed).toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-400 mt-2 truncate">
                  รอส่ง {kpi.pending.toLocaleString()} · เลื่อนส่ง {kpi.postponed.toLocaleString()}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
                <p className="text-xs font-medium text-slate-500">จำนวนแพ็ครวม</p>
                <p className="text-2xl font-bold text-[#2563EB] mt-1.5 leading-none">
                  {kpi.totalPacks.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-400 mt-2 truncate">
                  350: {kpi.qty350.toLocaleString()} · 600: {kpi.qty600.toLocaleString()} · 1500: {kpi.qty1500.toLocaleString()}
                </p>
              </div>
            </div>

            {/* Search & Filter Toolbar Card */}
            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs space-y-3">
              {/* Row 1: Segmented 2-Tab Switcher (All / Jobs / Completed_Jobs) + Search */}
              <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
                <div
                  id="online-delivery-tab-select"
                  role="tablist"
                  aria-label="เลือกแท็บ Google Sheet"
                  className="inline-flex items-center bg-slate-100 p-1 rounded-xl gap-1 shrink-0 max-w-full overflow-x-auto no-scrollbar"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedTab === 'all'}
                    onClick={() => setSelectedTab('all')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                      selectedTab === 'all'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ทั้งหมด ({allRecords.length.toLocaleString()})
                  </button>
                  {tabs.map((t) => {
                    const active = selectedTab === t.name;
                    const tabLabel = t.name === 'Driver_POD' ? 'บันทึกคนขับ' : t.name;
                    return (
                      <button
                        key={t.name}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedTab(t.name)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                          active
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tabLabel} ({t.rowCount.toLocaleString()})
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex-1 min-w-0">
                  <input
                    id="online-delivery-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ค้นหา Job ID, ชื่อลูกค้า, เบอร์โทร, เขต, SKU, ทะเบียนรถ, ชื่อคนขับ..."
                    className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors placeholder:text-slate-400"
                  />
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="ล้างคำค้นหา"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Row 2: Channel, Status, Driver, Checked Filters */}
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <select
                  id="online-delivery-channel-filter"
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value)}
                  aria-label="กรองตามช่องทาง"
                  className="min-w-0 max-w-full sm:max-w-[180px] px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="all">ทุกช่องทาง</option>
                  {distinctChannels.map((ch) => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                </select>

                <select
                  id="online-delivery-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="กรองตามสถานะจัดส่ง"
                  className="min-w-0 max-w-full sm:max-w-[200px] px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="all">ทุกสถานะ</option>
                  <option value="pending">รอจัดส่ง / กำลังดำเนินการ</option>
                  <option value="completed">ส่งสำเร็จ</option>
                  <option value="postponed">เลื่อนส่ง / มีปัญหา</option>
                  <option value="cancelled">ยกเลิก / ตีกลับ</option>
                </select>

                <select
                  id="online-delivery-driver-filter"
                  value={driverFilter}
                  onChange={(e) => setDriverFilter(e.target.value)}
                  aria-label="กรองตามพนักงานจัดส่งหรือทะเบียนรถ"
                  className="min-w-0 max-w-full sm:max-w-[210px] px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="all">รถ/คนขับทั้งหมด</option>
                  {distinctDrivers.map((d) => (
                    <option key={d.plate} value={d.plate}>
                      {d.label}
                    </option>
                  ))}
                </select>

                <select
                  id="online-delivery-checked-filter"
                  value={checkedFilter}
                  onChange={(e) => setCheckedFilter(e.target.value)}
                  aria-label="กรองตามสถานะการตรวจสอบ"
                  className="min-w-0 max-w-full sm:max-w-[190px] px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:bg-white focus:ring-2 focus:ring-blue-500 cursor-pointer truncate"
                >
                  <option value="all">การตรวจสอบทั้งหมด</option>
                  {distinctChecked.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value="__empty__">ยังไม่ระบุ</option>
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ล้างตัวกรอง</span>
                  </button>
                )}
              </div>
            </div>

            {/* Data Empty State */}
            {filteredRecords.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-8 sm:p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <Package className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm sm:text-base font-bold text-slate-800">
                    ไม่พบรายการจัดส่งที่ตรงกับเงื่อนไข
                  </h3>
                  <p className="text-xs text-slate-500">
                    {hasActiveFilters
                      ? 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองเพื่อดูรายการทั้งหมด'
                      : 'ยังไม่มีข้อมูลการจัดส่งในแท็บ Jobs และ Completed_Jobs'}
                  </p>
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ล้างตัวกรองทั้งหมด</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Desktop High-Density Data Table — Fits 100% viewport width with proportional columns */}
                <div className="hidden lg:block w-full bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                  <table className="w-full table-fixed text-left border-collapse">
                    <colgroup>
                      <col className="w-[12%]" />
                      <col className="w-[14%]" />
                      <col className="w-[21%]" />
                      <col className="w-[16%]" />
                      <col className="w-[7%]" />
                      <col className="w-[14%]" />
                      <col className="w-[13%]" />
                      <col className="w-[3%]" />
                    </colgroup>
                    <thead>
                      <tr className="bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500">
                        <th className="py-3 pl-3.5 xl:pl-4 pr-2 truncate">แท็บ / วันที่</th>
                        <th className="py-3 px-2 xl:px-2.5 truncate">รหัสงาน / ช่องทาง</th>
                        <th className="py-3 px-2 xl:px-2.5 truncate">ลูกค้า / เขตจัดส่ง</th>
                        <th className="py-3 px-2 xl:px-2.5 truncate">สินค้า (SKU)</th>
                        <th className="py-3 px-2 text-right truncate">แพ็ค</th>
                        <th className="py-3 px-2 xl:px-2.5 truncate">รถ / คนขับ</th>
                        <th className="py-3 px-2 xl:px-2.5 truncate">สถานะ</th>
                        <th className="py-3 pl-1 pr-2.5 xl:pr-3" aria-label="รายละเอียด" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {visibleRecords.map((rec) => {
                        const statusInfo = classifyDeliveryStatus(rec.status);
                        const packParts: string[] = [];
                        if (rec.qty350ml > 0) packParts.push(`350ml ×${rec.qty350ml}`);
                        if (rec.qty600ml > 0) packParts.push(`600ml ×${rec.qty600ml}`);
                        if (rec.qty1500ml > 0) packParts.push(`1500ml ×${rec.qty1500ml}`);
                        const customerSubline =
                          [rec.customerPhone, rec.district].filter(Boolean).join(' · ') || '-';
                        const packSummary = packParts.join(' · ') || '-';
                        const driverDisplay =
                          formatOnlineDriverLabel(rec.driver, rec.driverName) || '-';

                        return (
                          <tr
                            key={rec.uid}
                            onClick={() => setSelectedRecord(rec)}
                            onMouseEnter={() => handleRowHoverPrefetch(rec)}
                            onMouseLeave={handleRowHoverCancel}
                            className="hover:bg-blue-50/30 transition-colors cursor-pointer group"
                          >
                            <td className="py-3 pl-3.5 xl:pl-4 pr-2 align-top tabular-nums">
                              <div className="font-semibold text-slate-900 truncate" title={rec.sheetTab}>
                                {rec.sheetTab}
                              </div>
                              <div
                                className="text-[11px] text-slate-400 mt-0.5 truncate"
                                title={rec.purchaseDateDisplay || '-'}
                              >
                                {rec.purchaseDateDisplay || '-'}
                              </div>
                            </td>

                            <td className="py-3 px-2 xl:px-2.5 align-top">
                              <div
                                className="font-mono text-[11px] xl:text-[12px] font-semibold text-slate-900 tabular-nums truncate"
                                title={rec.jobId}
                              >
                                {rec.jobId}
                              </div>
                              <div
                                className={`text-[11px] font-semibold mt-0.5 truncate ${getChannelAccentClass(rec.jobType)}`}
                                title={rec.jobType}
                              >
                                {rec.jobType}
                              </div>
                            </td>

                            <td className="py-3 px-2 xl:px-2.5 align-top">
                              <div
                                className="font-semibold text-slate-900 truncate"
                                title={rec.customerName}
                              >
                                {rec.customerName}
                              </div>
                              <div
                                className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums"
                                title={customerSubline}
                              >
                                {customerSubline}
                              </div>
                            </td>

                            <td className="py-3 px-2 xl:px-2.5 align-top">
                              <div
                                className="font-mono text-[11px] xl:text-[12px] font-medium text-slate-800 truncate"
                                title={rec.sku || '-'}
                              >
                                {rec.sku || '-'}
                              </div>
                              <div
                                className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums"
                                title={packSummary}
                              >
                                {packSummary}
                              </div>
                            </td>

                            <td className="py-3 px-2 align-top text-right tabular-nums">
                              <span className="font-bold text-slate-900 text-[13px] whitespace-nowrap">
                                {rec.totalQty.toLocaleString()}
                              </span>
                            </td>

                            <td className="py-3 px-2 xl:px-2.5 align-top">
                              <div
                                className="font-medium text-slate-800 truncate"
                                title={driverDisplay}
                              >
                                {driverDisplay}
                              </div>
                              {rec.checkedStatus && (
                                <div
                                  className="text-[11px] text-slate-400 mt-0.5 truncate"
                                  title={rec.checkedStatus}
                                >
                                  {rec.checkedStatus}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-2 xl:px-2.5 align-top tabular-nums">
                              <div
                                className={`font-semibold truncate ${statusInfo.textClass}`}
                                title={statusInfo.label}
                              >
                                {statusInfo.label}
                              </div>
                              {rec.deliveredTimeDisplay && (
                                <div
                                  className="text-[11px] text-slate-500 mt-0.5 truncate"
                                  title={`ส่ง ${rec.deliveredTimeDisplay}`}
                                >
                                  ส่ง {rec.deliveredTimeDisplay}
                                </div>
                              )}
                              {rec.driverNote && (
                                <div
                                  className="text-[11px] text-slate-400 mt-0.5 truncate"
                                  title={rec.driverNote}
                                >
                                  {rec.driverNote}
                                </div>
                              )}
                            </td>

                            <td className="py-3 pl-1 pr-2.5 xl:pr-3 align-middle text-right">
                              <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-600 transition-colors inline-block" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Clean Card List */}
                <div className="lg:hidden space-y-2.5">
                  {visibleRecords.map((rec) => {
                    const statusInfo = classifyDeliveryStatus(rec.status);
                    const packParts: string[] = [];
                    if (rec.qty350ml > 0) packParts.push(`350ml ×${rec.qty350ml}`);
                    if (rec.qty600ml > 0) packParts.push(`600ml ×${rec.qty600ml}`);
                    if (rec.qty1500ml > 0) packParts.push(`1500ml ×${rec.qty1500ml}`);

                    return (
                      <button
                        key={rec.uid}
                        type="button"
                        onClick={() => setSelectedRecord(rec)}
                        className="w-full text-left bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs active:bg-slate-50 transition-colors cursor-pointer space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 truncate">
                              {rec.customerName}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap tabular-nums">
                              <span className={`font-semibold ${getChannelAccentClass(rec.jobType)}`}>
                                {rec.jobType}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">{rec.jobId}</span>
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <div className={`text-xs font-bold ${statusInfo.textClass}`}>
                              {statusInfo.label}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              แท็บ {rec.sheetTab}
                            </div>
                          </div>
                        </div>

                        <div className="text-xs text-slate-600 flex items-center justify-between gap-2 pt-1 border-t border-slate-100 tabular-nums">
                          <span className="truncate">
                            {[
                              rec.district || 'ไม่ระบุเขต',
                              rec.driver ? `รถ ${formatOnlineDriverLabel(rec.driver, rec.driverName)}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          <span className="font-bold text-slate-900 shrink-0">
                            {rec.totalQty.toLocaleString()} แพ็ค
                          </span>
                        </div>

                        {(rec.deliveredTimeDisplay || rec.purchaseDateDisplay || packParts.length > 0 || rec.driverNote) && (
                          <div className="text-[11px] text-slate-500 truncate tabular-nums">
                            {[
                              rec.deliveredTimeDisplay
                                ? `ส่ง ${rec.deliveredTimeDisplay}`
                                : rec.purchaseDateDisplay
                                ? `สั่ง ${rec.purchaseDateDisplay}`
                                : '',
                              packParts.join(' · '),
                              rec.driverNote,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Pagination Load More */}
                {filteredRecords.length > visibleCount && (
                  <div className="flex justify-center pt-1 pb-4">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((prev) => prev + 40)}
                      className="px-5 py-2.5 bg-white hover:bg-slate-50 border border-slate-200/90 text-slate-700 text-xs sm:text-sm font-semibold rounded-xl shadow-2xs transition-colors cursor-pointer tabular-nums"
                    >
                      โหลดเพิ่มอีก {Math.min(40, filteredRecords.length - visibleCount).toLocaleString()} รายการ (เหลือ {(filteredRecords.length - visibleCount).toLocaleString()} รายการ)
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* Record Detail Modal */}
        {selectedRecord && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 animate-in fade-in duration-150"
            onClick={() => setSelectedRecord(null)}
          >
            <div
              className="bg-white w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[88vh] flex flex-col overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-200/80 flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className={`font-bold ${getChannelAccentClass(selectedRecord.jobType)}`}>
                      {selectedRecord.jobType}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>แท็บ {selectedRecord.sheetTab}</span>
                    <span aria-hidden="true">·</span>
                    <span>แถวที่ {selectedRecord.rowNumber}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <h3 className="text-base font-extrabold text-slate-900 font-mono truncate">
                      {selectedRecord.jobId}
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleCopyJobId(selectedRecord.jobId)}
                      title="คัดลอก Job ID"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                    >
                      {copiedJobId ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyTrackingLink(selectedRecord)}
                      title="คัดลอกลิงก์ติดตามพัสดุ 1-Click สำหรับลูกค้า"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer shrink-0"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>ลิงก์ติดตาม</span>
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  aria-label="ปิดหน้าต่างรายละเอียด"
                  className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto space-y-5 text-sm">
                {/* Status Summary Row */}
                {(() => {
                  const st = classifyDeliveryStatus(selectedRecord.status);
                  const isCompletedSheet = selectedRecord.sheetTab === 'Completed_Jobs';
                  const isCheckedDone = selectedRecord.checkedStatus.trim() === ONLINE_CHECKED_DONE;
                  return (
                    <div className="space-y-3 pb-4 border-b border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-[11px] font-medium text-slate-400">สถานะการจัดส่ง</p>
                          <p className={`text-sm font-bold mt-0.5 flex items-center gap-1.5 ${st.textClass}`}>
                            {st.category === 'completed' ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                            ) : st.category === 'postponed' || st.category === 'cancelled' ? (
                              <AlertCircle className="w-4 h-4 shrink-0" />
                            ) : (
                              <Clock className="w-4 h-4 shrink-0" />
                            )}
                            <span>{st.label}</span>
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] font-medium text-slate-400">การตรวจสอบ (Checked)</p>
                          <p
                            className={`text-sm font-bold mt-0.5 inline-flex items-center gap-1.5 ${
                              isCheckedDone
                                ? 'text-emerald-700'
                                : selectedRecord.checkedStatus
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {isCheckedDone && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                            <span>{selectedRecord.checkedStatus || 'ยังไม่ระบุ'}</span>
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Customer & Address */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-500">ข้อมูลลูกค้าและที่อยู่จัดส่ง</h4>
                  <div className="space-y-1.5">
                    <p className="text-sm font-bold text-slate-900">{selectedRecord.customerName}</p>
                    {selectedRecord.customerPhone && (
                      <a
                        href={`tel:${selectedRecord.customerPhone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 tabular-nums"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{selectedRecord.customerPhone}</span>
                      </a>
                    )}
                    <p className="text-xs text-slate-600 leading-relaxed pt-1">
                      {selectedRecord.deliveryAddress || '-'}
                    </p>
                    {selectedRecord.district && (
                      <p className="text-xs text-slate-500">
                        พื้นที่: <span className="font-medium text-slate-700">{selectedRecord.district}</span>
                      </p>
                    )}
                    {selectedRecord.customerNote && (
                      <p className="text-xs text-amber-800 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3 py-2 mt-2">
                        หมายเหตุลูกค้า: {selectedRecord.customerNote}
                      </p>
                    )}
                  </div>
                </div>

                {/* Product Quantities */}
                <div className="space-y-2.5 pt-4 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-500">รายการสินค้า</h4>
                    {selectedRecord.sku && (
                      <span className="text-xs font-mono font-semibold text-slate-700">
                        SKU: {selectedRecord.sku}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/70">
                      <p className="text-[11px] text-slate-500">350 ML</p>
                      <p className="text-base font-bold text-slate-900 mt-0.5">
                        {selectedRecord.qty350ml.toLocaleString()}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/70">
                      <p className="text-[11px] text-slate-500">600 ML</p>
                      <p className="text-base font-bold text-slate-900 mt-0.5">
                        {selectedRecord.qty600ml.toLocaleString()}
                      </p>
                    </div>
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/70">
                      <p className="text-[11px] text-slate-500">1500 ML</p>
                      <p className="text-base font-bold text-slate-900 mt-0.5">
                        {selectedRecord.qty1500ml.toLocaleString()}
                      </p>
                    </div>
                    <div className="bg-blue-50/80 rounded-xl p-2.5 border border-blue-200/70">
                      <p className="text-[11px] text-blue-700 font-medium">รวมแพ็ค</p>
                      <p className="text-base font-extrabold text-blue-700 mt-0.5">
                        {selectedRecord.totalQty.toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Logistics & Driver Info */}
                <div className="space-y-2.5 pt-4 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-slate-500">ข้อมูลการจัดส่งและคนขับ</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="flex items-start gap-2 text-slate-700">
                      <Truck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1">
                        <div>
                          รถ/คนขับ:{' '}
                          <strong className="text-slate-900">
                            {formatOnlineDriverLabel(selectedRecord.driver, selectedRecord.driverName) || '-'}
                          </strong>
                        </div>
                        {selectedRecord.driverPhone && (
                          <a
                            href={`tel:${selectedRecord.driverPhone.replace(/[^\d+]/g, '')}`}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 tabular-nums"
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>โทรหาคนขับ: {selectedRecord.driverPhone}</span>
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-slate-700">
                      <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>
                        วันที่สั่งซื้อ:{' '}
                        <strong className="text-slate-900">
                          {selectedRecord.purchaseDateDisplay || '-'}
                        </strong>
                      </span>
                    </div>
                    {selectedRecord.deliveredTimeDisplay && (
                      <div className="flex items-center gap-2 text-slate-700 sm:col-span-2">
                        <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                        <span>
                          เวลาบันทึกส่ง:{' '}
                          <strong className="text-slate-900">
                            {selectedRecord.deliveredTimeDisplay}
                          </strong>
                        </span>
                      </div>
                    )}
                  </div>

                  {selectedRecord.driverNote && (
                    <div className="flex items-start gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2.5">
                      <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-slate-800">หมายเหตุคนขับ: </span>
                        <span>{selectedRecord.driverNote}</span>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const gps = parseGpsCoords(selectedRecord.deliveryLocation);
                    if (!gps) return null;
                    return (
                      <a
                        href={`https://www.google.com/maps?q=${gps.lat},${gps.lng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors"
                      >
                        <MapPin className="w-4 h-4" />
                        <span className="tabular-nums">
                          เปิดพิกัดจัดส่งบน Google Maps ({gps.lat.toFixed(5)}, {gps.lng.toFixed(5)})
                        </span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    );
                  })()}
                </div>

                {/* Delivery Proof Photos (On-Demand from Delivered_Picture Drive Folder) */}
                {(() => {
                  const hasAnyPhotoField = photoSlotDefs.some((d) => Boolean(d.rawValue.trim()));
                  if (!hasAnyPhotoField && selectedRecord.sheetTab !== 'Completed_Jobs') {
                    return null;
                  }

                  const foundCount = resolvedPhotos
                    ? photoSlotDefs.filter((d) => {
                        const s = resolvedPhotos[d.key];
                        return s && (s.status === 'found' || s.status === 'direct_url');
                      }).length
                    : 0;

                  return (
                    <div className="space-y-3 pt-4 border-t border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Camera className="w-4 h-4 text-blue-600 shrink-0" />
                          <h4 className="text-xs font-bold text-slate-700">
                            รูปภาพหลักฐานการจัดส่ง
                          </h4>
                          {!isLoadingPhotos && resolvedPhotos && !resolvedPhotos.needsGasUpdate && (
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              · พบ {foundCount}/3 รูป
                            </span>
                          )}
                        </div>
                        {hasAnyPhotoField && (
                          <button
                            type="button"
                            onClick={() => loadSelectedRecordPhotos(selectedRecord, true)}
                            disabled={isLoadingPhotos}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:text-blue-700 bg-slate-100 hover:bg-blue-50 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${isLoadingPhotos ? 'animate-spin' : ''}`} />
                            <span>{isLoadingPhotos ? 'กำลังโหลด...' : 'โหลดรูปใหม่'}</span>
                          </button>
                        )}
                      </div>

                      {/* One-time GAS Upgrade Notice if deployed GAS is still on an older version */}
                      {resolvedPhotos?.needsGasUpdate && (
                        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200/90 space-y-2.5">
                          <div className="flex items-start gap-2 text-xs text-amber-900">
                            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                            <div className="space-y-1">
                              <p className="font-bold">
                                ต้องอัปเดต Google Apps Script เป็นเวอร์ชัน v7 (ทำครั้งเดียว)
                              </p>
                              <p className="text-[11px] text-amber-800 leading-relaxed">
                                โฟลเดอร์ <span className="font-mono font-semibold">Delivered_Picture</span> เชื่อมต่อพร้อมแล้ว
                                เพียงคัดลอกโค้ด <strong>Code.gs (v7)</strong> ไปวางทับใน Apps Script แล้วกด <strong>Deploy เวอร์ชันใหม่</strong> จากนั้นกดปุ่มโหลดรูปอีกครั้งครับ
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleCopyGasCode}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                                copiedGasCode
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-900 hover:bg-slate-800 text-white'
                              }`}
                            >
                              {copiedGasCode ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>คัดลอก Code.gs (v7) แล้ว</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>คัดลอก Code.gs (v7)</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => loadSelectedRecordPhotos(selectedRecord, true)}
                              disabled={isLoadingPhotos}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>ลองโหลดรูปอีกครั้ง</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {!hasAnyPhotoField ? (
                        <p className="text-xs text-slate-400">ยังไม่มีข้อมูลรูปภาพในรายการนี้</p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {photoSlotDefs.map((def) => {
                            const rawClass = classifyOnlinePhotoValue(def.rawValue);
                            const slot = resolvedPhotos ? resolvedPhotos[def.key] : null;
                            const imgSrc = getSlotPreviewSrc(slot);
                            const isImgFailed = Boolean(failedImgKeys[def.key]);
                            const isImgLoaded = Boolean(loadedImgKeys[def.key]);
                            const isFallbackLoading = Boolean(fallbackLoadingKeys[def.key]);
                            const showLoading =
                              (isLoadingPhotos && rawClass === 'drive_path') || isFallbackLoading;

                            return (
                              <div
                                key={def.key}
                                className="rounded-xl border border-slate-200/90 bg-slate-50/70 overflow-hidden flex flex-col"
                              >
                                <div className="aspect-[4/3] relative bg-slate-100 flex items-center justify-center overflow-hidden">
                                  {showLoading ? (
                                    <div className="absolute inset-0 bg-gradient-to-r from-slate-100 via-slate-200/75 to-slate-100 animate-pulse flex flex-col items-center justify-center gap-1.5 text-slate-400 p-3 text-center">
                                      <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                                      <span className="text-[11px] font-medium">
                                        {isFallbackLoading ? 'กำลังโหลดสำรอง...' : 'กำลังดึงรูป...'}
                                      </span>
                                    </div>
                                  ) : imgSrc && !isImgFailed ? (
                                    <button
                                      type="button"
                                      onClick={() => setLightboxKey(def.key)}
                                      className="w-full h-full relative group cursor-pointer focus:outline-none"
                                      aria-label={`ขยายดู${def.label}`}
                                    >
                                      {!isImgLoaded && (
                                        <div
                                          aria-hidden="true"
                                          className="absolute inset-0 bg-gradient-to-r from-slate-100 via-slate-200/75 to-slate-100 animate-pulse"
                                        />
                                      )}
                                      <img
                                        key={`${selectedRecord.uid}-${def.key}-${imgSrc}`}
                                        ref={(el) => {
                                          if (el && el.complete && el.naturalWidth > 0 && !isImgLoaded) {
                                            setLoadedImgKeys((prev) =>
                                              prev[def.key] ? prev : { ...prev, [def.key]: true }
                                            );
                                          }
                                        }}
                                        src={imgSrc}
                                        alt={`${def.label} - ${selectedRecord.jobId}`}
                                        referrerPolicy="no-referrer"
                                        decoding="async"
                                        fetchPriority="high"
                                        onLoad={() =>
                                          setLoadedImgKeys((prev) =>
                                            prev[def.key] ? prev : { ...prev, [def.key]: true }
                                          )
                                        }
                                        onError={() => handleSlotImageError(def.key, slot)}
                                        className={`w-full h-full object-cover transition-all duration-200 group-hover:scale-105 ${
                                          isImgLoaded ? 'opacity-100' : 'opacity-0'
                                        }`}
                                      />
                                      <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/25 transition-colors flex items-center justify-center">
                                        <span className="opacity-0 group-hover:opacity-100 transition-opacity w-8 h-8 rounded-full bg-white/95 text-slate-800 flex items-center justify-center shadow-sm">
                                          <ZoomIn className="w-4 h-4" />
                                        </span>
                                      </div>
                                    </button>
                                  ) : rawClass === 'upload_error' ? (
                                    <div className="flex flex-col items-center justify-center gap-1.5 text-amber-700 p-3 text-center">
                                      <AlertCircle className="w-5 h-5 text-amber-500" />
                                      <span className="text-[11px] font-medium leading-snug">
                                        AppSheet อัปโหลดรูปไม่สำเร็จ
                                      </span>
                                    </div>
                                  ) : rawClass === 'empty' ? (
                                    <div className="flex flex-col items-center justify-center gap-1 text-slate-400 p-3 text-center">
                                      <ImageOff className="w-5 h-5" />
                                      <span className="text-[11px]">ไม่มีรูปภาพ</span>
                                    </div>
                                  ) : (
                                    <div className="flex flex-col items-center justify-center gap-1 text-slate-400 p-3 text-center">
                                      <ImageOff className="w-5 h-5" />
                                      <span className="text-[11px] leading-snug">
                                        {resolvedPhotos?.needsGasUpdate
                                          ? 'รออัปเดต Apps Script (v6)'
                                          : isImgFailed
                                          ? 'ไม่สามารถแสดงรูปภาพได้'
                                          : slot?.error || 'ไม่พบไฟล์รูปภาพ'}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                <div className="px-2.5 py-2 bg-white border-t border-slate-200/70 flex items-center justify-between gap-1.5">
                                  <span className="text-[11px] font-semibold text-slate-700 truncate">
                                    {def.label}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Inline Error / GAS v6 Upgrade Notice right above Footer */}
              {selectedRecord.sheetTab === 'Completed_Jobs' && checkedUpdateError && (
                <div className="px-5 py-3 bg-amber-50 border-t border-amber-200/90 space-y-2 shrink-0">
                  <div className="flex items-start gap-2 text-xs text-amber-900">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="font-bold">
                        {checkedUpdateError.needsGasUpdate
                          ? 'ต้องอัปเดต Google Apps Script เป็นเวอร์ชัน v6 (ทำครั้งเดียว)'
                          : 'ไม่สามารถอัปเดตคอลัมน์ Checked ได้'}
                      </p>
                      <p className="text-[11px] text-amber-800 leading-relaxed">
                        {checkedUpdateError.message}
                      </p>
                    </div>
                  </div>
                  {checkedUpdateError.needsGasUpdate && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyGasCode}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                          copiedGasCode
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 text-white'
                        }`}
                      >
                        {copiedGasCode ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>คัดลอก Code.gs (v7) แล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>คัดลอก Code.gs (v7)</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMarkAsChecked(selectedRecord)}
                        disabled={isUpdatingChecked}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingChecked ? 'animate-spin' : ''}`} />
                        <span>ลองบันทึกอีกครั้ง</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Modal Footer */}
              <div className="px-5 py-3.5 border-t border-slate-200/80 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2">
                  {selectedRecord.sheetTab === 'Completed_Jobs' &&
                    (selectedRecord.checkedStatus.trim() === ONLINE_CHECKED_DONE ? (
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>ตรวจสอบแล้ว (เช็คแล้ว)</span>
                      </div>
                    ) : canCheckOnlineDelivery ? (
                      <button
                        id="btn-mark-online-checked"
                        type="button"
                        onClick={() => handleMarkAsChecked(selectedRecord)}
                        disabled={isUpdatingChecked}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm shadow-emerald-600/20 transition-colors cursor-pointer"
                      >
                        {isUpdatingChecked ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                            <span>กำลังบันทึก...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>เปลี่ยนเป็น "เช็คแล้ว"</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <Clock className="w-4 h-4 shrink-0 text-slate-400" />
                        <span>ยังไม่เช็ค · สิทธิ์ดูอย่างเดียว</span>
                      </div>
                    ))}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors cursor-pointer ml-auto"
                >
                  ปิดหน้าต่าง
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Fullscreen Photo Lightbox */}
        {selectedRecord && lightboxKey && (() => {
          const currentIdx = viewablePhotoSlots.findIndex((p) => p.key === lightboxKey);
          const currentItem = currentIdx >= 0 ? viewablePhotoSlots[currentIdx] : null;
          if (!currentItem) return null;

          const hasMultiple = viewablePhotoSlots.length > 1;
          const handlePrev = (e: React.MouseEvent) => {
            e.stopPropagation();
            const prevIdx = (currentIdx - 1 + viewablePhotoSlots.length) % viewablePhotoSlots.length;
            setLightboxKey(viewablePhotoSlots[prevIdx].key);
          };
          const handleNext = (e: React.MouseEvent) => {
            e.stopPropagation();
            const nextIdx = (currentIdx + 1) % viewablePhotoSlots.length;
            setLightboxKey(viewablePhotoSlots[nextIdx].key);
          };

          return (
            <div
              className="fixed inset-0 z-[60] bg-slate-950/92 flex flex-col items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150"
              onClick={() => setLightboxKey(null)}
            >
              {/* Lightbox Top Bar */}
              <div
                className="w-full max-w-5xl flex items-center justify-between gap-3 text-white mb-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">
                    {currentItem.label}
                    {hasMultiple && (
                      <span className="text-xs font-normal text-slate-300 ml-2 tabular-nums">
                        ({currentIdx + 1}/{viewablePhotoSlots.length})
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-300 font-mono truncate">
                    {selectedRecord.jobId} · {selectedRecord.customerName}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setLightboxKey(null)}
                    aria-label="ปิดหน้าต่างรูปขยาย"
                    className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Lightbox Image Stage */}
              <div
                className="relative flex-1 w-full max-w-5xl flex items-center justify-center min-h-0"
                onClick={(e) => e.stopPropagation()}
              >
                {hasMultiple && (
                  <button
                    type="button"
                    onClick={handlePrev}
                    aria-label="รูปก่อนหน้า"
                    className="absolute left-1 sm:left-3 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                )}

                <div className="relative flex items-center justify-center max-h-[80vh] max-w-full">
                  {/* Instant cached w480 preview prevents blank flash while w1600 HD streams in */}
                  {currentItem.previewSrc &&
                    currentItem.fullSrc &&
                    currentItem.fullSrc !== currentItem.previewSrc && (
                      <img
                        src={currentItem.previewSrc}
                        alt=""
                        aria-hidden="true"
                        referrerPolicy="no-referrer"
                        className={`max-h-[80vh] max-w-full object-contain rounded-xl shadow-2xl select-none transition-opacity duration-200 ${
                          lightboxHdLoaded ? 'opacity-0' : 'opacity-100'
                        }`}
                      />
                    )}
                  <img
                    key={`${selectedRecord.uid}-${currentItem.key}-${currentItem.fullSrc || currentItem.previewSrc}`}
                    ref={(el) => {
                      if (el && el.complete && el.naturalWidth > 0 && !lightboxHdLoaded) {
                        setLightboxHdLoaded(true);
                      }
                    }}
                    src={currentItem.fullSrc || currentItem.previewSrc}
                    alt={`${currentItem.label} - ${selectedRecord.jobId}`}
                    referrerPolicy="no-referrer"
                    decoding="async"
                    onLoad={() => setLightboxHdLoaded(true)}
                    className={`max-h-[80vh] max-w-full object-contain rounded-xl shadow-2xl select-none transition-opacity duration-200 ${
                      currentItem.previewSrc &&
                      currentItem.fullSrc &&
                      currentItem.fullSrc !== currentItem.previewSrc
                        ? `absolute inset-0 m-auto ${lightboxHdLoaded ? 'opacity-100' : 'opacity-0'}`
                        : 'opacity-100'
                    }`}
                  />
                </div>

                {hasMultiple && (
                  <button
                    type="button"
                    onClick={handleNext}
                    aria-label="รูปถัดไป"
                    className="absolute right-1 sm:right-3 z-10 p-2.5 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white border border-white/15 transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    );
  }
);
