import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  OnlineCustomerCase,
  OnlineCustomerCasePlatform,
  OnlineCustomerCaseStatus,
  OnlineCustomerCaseTabType,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  appendOnlineCustomerCaseToSheet,
  deleteOnlineCustomerCaseFromSheet,
  fetchOnlineCustomerCasesFromSheet,
  resolveDomainSpreadsheetId,
  updateOnlineCustomerCaseInSheet,
} from '../services/googleSheets';
import {
  isMissingCustomerCaseImageUrlsColumnError,
  isSupabaseOnlineOpsPrimaryActive,
  normalizeCustomerCaseImageUrls,
  ONLINE_CUSTOMER_CASES_IMAGE_COLUMN_SQL,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  CUSTOMER_CASE_PHOTO_FOLDER_URL,
  extractDriveFileId,
  getDriveImageDisplayUrl,
  uploadCustomerCasePhotoToDrive,
} from '../services/googleDrive';
import {
  formatThaiWorkDate,
  normalizeWorkDateIso,
} from '../services/hiredTransferSlipPrint';
import { hasPermission } from '../services/permissions';
import { computeAuditDiff, logAuditEvent } from '../services/auditLogger';
import { getTodayBangkokIso } from '../utils/commonHelpers';
import {
  AlertCircle,
  ArrowRightCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';

interface OnlineCustomerCasesViewProps {
  sheetsConfig: SheetsConfig;
  currentUser?: StaffUser;
  roleList?: RoleDefinition[];
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

const LOCAL_CASES_CACHE_KEY = 'iora_online_customer_cases_cache_v1';

const CASE_PLATFORMS: readonly OnlineCustomerCasePlatform[] = [
  'Shopee',
  'Lazada',
  'Tiktok',
  'LineOA',
  'Thaimart',
] as const;

const CASE_STATUSES: readonly OnlineCustomerCaseStatus[] = [
  'กำลังแก้ไข',
  'แก้ไขสำเร็จ',
  'หลุดส่ง',
  'ขนส่งไม่โทร',
  'ลูกค้าไม่พอใจ',
] as const;

const ALL_CASE_TABS: readonly OnlineCustomerCaseTabType[] = [
  'daily',
  'pending_fix',
  'complaint',
] as const;

const CASE_TAB_LABELS: Record<OnlineCustomerCaseTabType, string> = {
  daily: 'ปัญหารายวัน',
  pending_fix: 'ปัญหาที่ต้องแก้',
  complaint: 'เรื่องร้องเรียน',
};

const MAX_CASE_PHOTOS = 3;

interface PendingLocalPhoto {
  id: string;
  file: File;
  previewUrl: string;
  uploadedUrl?: string;
}

function hasCaseStatusColumn(tabType: OnlineCustomerCaseTabType): boolean {
  return tabType === 'pending_fix' || tabType === 'complaint';
}

function formatThaiRecordedTime(iso?: string): string {
  const raw = String(iso || '').trim();
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  try {
    const formatted = new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    return `${formatted} น.`;
  } catch {
    const bkk = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    const hh = String(bkk.getUTCHours()).padStart(2, '0');
    const mm = String(bkk.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm} น.`;
  }
}

function getDriveOpenUrl(url: string): string {
  const clean = String(url || '').trim();
  if (!clean) return CUSTOMER_CASE_PHOTO_FOLDER_URL;
  const fileId = extractDriveFileId(clean);
  if (fileId) return `https://drive.google.com/file/d/${fileId}/view`;
  return clean;
}

const CaseDriveImage: React.FC<{
  url: string;
  width?: number;
  alt: string;
  className?: string;
}> = ({ url, width = 320, alt, className = '' }) => {
  const [fallbackStep, setFallbackStep] = useState<number>(0);

  useEffect(() => {
    setFallbackStep(0);
  }, [url]);

  const fileId = extractDriveFileId(url);
  const resolvedSrc = useMemo(() => {
    if (!url) return '';
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    if (fileId) {
      if (fallbackStep === 0) return getDriveImageDisplayUrl(fileId, width);
      if (fallbackStep === 1) return `https://lh3.googleusercontent.com/d/${fileId}=w${width}`;
      return '';
    }
    return fallbackStep === 0 ? url : '';
  }, [url, fileId, width, fallbackStep]);

  if (!resolvedSrc) {
    return (
      <div className={`flex items-center justify-center bg-slate-100 text-slate-400 ${className}`}>
        <ImageIcon className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFallbackStep((prev) => prev + 1)}
      className={className}
    />
  );
};

function createCaseRecordId(): string {
  return `case_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Generates next auto-increment case number across both tabs in format CASEYYYYMM####
 * e.g. CASE2026120001 (resets sequence to 0001 each month).
 */
function generateNextCaseNumber(allCases: OnlineCustomerCase[], caseDateIso?: string): string {
  const normalizedDate = normalizeWorkDateIso(caseDateIso) || getTodayBangkokIso();
  const ymMatch = normalizedDate.match(/^(\d{4})-(\d{2})/);
  const today = getTodayBangkokIso();
  const year = ymMatch ? ymMatch[1] : today.slice(0, 4);
  const month = ymMatch ? ymMatch[2] : today.slice(5, 7);
  const prefix = `CASE${year}${month}`;
  const regex = new RegExp(`^${prefix}(\\d{4,})$`, 'i');

  let maxSeq = 0;
  for (const item of allCases) {
    const match = String(item.caseNumber || '').trim().match(regex);
    if (match) {
      const seq = Number(match[1]);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

function loadCachedCases(): OnlineCustomerCase[] {
  try {
    const raw = localStorage.getItem(LOCAL_CASES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c: any) => c && typeof c.id === 'string')
      .map((c: any) => ({
        ...c,
        caseDate: normalizeWorkDateIso(c.caseDate),
        imageUrls: normalizeCustomerCaseImageUrls(c.imageUrls),
      }));
  } catch {
    return [];
  }
}

function saveCachedCases(cases: OnlineCustomerCase[]): void {
  try {
    localStorage.setItem(LOCAL_CASES_CACHE_KEY, JSON.stringify(cases.slice(0, 1000)));
  } catch {
    // ignore storage quota errors
  }
}

function sortCasesDesc(list: OnlineCustomerCase[]): OnlineCustomerCase[] {
  return [...list].sort((a, b) => {
    const dCmp = (b.caseDate || '').localeCompare(a.caseDate || '');
    if (dCmp !== 0) return dCmp;
    const nCmp = (b.caseNumber || '').localeCompare(a.caseNumber || '');
    if (nCmp !== 0) return nCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
}

function getStatusTextClass(status: OnlineCustomerCaseStatus | ''): string {
  switch (status) {
    case 'แก้ไขสำเร็จ':
      return 'text-emerald-700';
    case 'กำลังแก้ไข':
      return 'text-blue-700';
    case 'หลุดส่ง':
    case 'ขนส่งไม่โทร':
      return 'text-amber-700';
    case 'ลูกค้าไม่พอใจ':
      return 'text-rose-700';
    default:
      return 'text-slate-600';
  }
}

function getStatusSelectClass(status: OnlineCustomerCaseStatus | ''): string {
  switch (status) {
    case 'แก้ไขสำเร็จ':
      return 'border-emerald-200 bg-emerald-50/50 text-emerald-800 focus:border-emerald-500';
    case 'กำลังแก้ไข':
      return 'border-blue-200 bg-blue-50/50 text-blue-800 focus:border-blue-500';
    case 'หลุดส่ง':
    case 'ขนส่งไม่โทร':
      return 'border-amber-200 bg-amber-50/50 text-amber-800 focus:border-amber-500';
    case 'ลูกค้าไม่พอใจ':
      return 'border-rose-200 bg-rose-50/50 text-rose-800 focus:border-rose-500';
    default:
      return 'border-slate-200 bg-white text-slate-700 focus:border-blue-500';
  }
}

export const OnlineCustomerCasesView: React.FC<OnlineCustomerCasesViewProps> = ({
  sheetsConfig,
  currentUser,
  roleList,
  onShowToast,
}) => {
  const canEdit = hasPermission(currentUser, 'online_customer_cases:edit', roleList);
  const canDelete = hasPermission(currentUser, 'online_customer_cases:delete', roleList);

  const dbSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  // Data state
  const [cases, setCases] = useState<OnlineCustomerCase[]>(() => loadCachedCases());
  const casesRef = useRef<OnlineCustomerCase[]>(cases);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active tab & filters (default date filter to today)
  const todayIso = useMemo(() => getTodayBangkokIso(), []);
  const [activeSubTab, setActiveSubTab] = useState<OnlineCustomerCaseTabType>('daily');
  const [startDate, setStartDate] = useState<string>(() => getTodayBangkokIso());
  const [endDate, setEndDate] = useState<string>(() => getTodayBangkokIso());
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Quick-Add Bar state (Daily tab only; remembers date and platform across saves)
  const [quickDate, setQuickDate] = useState<string>(() => getTodayBangkokIso());
  const [quickPlatform, setQuickPlatform] = useState<OnlineCustomerCasePlatform>('Shopee');
  const [quickOrderNumber, setQuickOrderNumber] = useState<string>('');
  const [quickNote, setQuickNote] = useState<string>('');
  const [quickPendingPhotos, setQuickPendingPhotos] = useState<PendingLocalPhoto[]>([]);
  const [isQuickUploading, setIsQuickUploading] = useState<boolean>(false);
  const [quickUploadStatus, setQuickUploadStatus] = useState<string>('');
  const quickOrderInputRef = useRef<HTMLInputElement | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);
  const isSupabasePrimaryRef = useRef<boolean>(false);

  // Background FIFO sync queue & per-row sync state
  type RowSyncState = 'syncing' | 'failed';
  const [syncStateById, setSyncStateById] = useState<Record<string, RowSyncState>>({});
  const syncStateByIdRef = useRef<Record<string, RowSyncState>>({});
  const syncPendingCountRef = useRef<Record<string, number>>({});
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());

  const setRowSyncState = useCallback((id: string, state: RowSyncState | null) => {
    const next = { ...syncStateByIdRef.current };
    if (state === null) {
      delete next[id];
    } else {
      next[id] = state;
    }
    syncStateByIdRef.current = next;
    setSyncStateById(next);
  }, []);

  const beginRowSync = useCallback(
    (id: string) => {
      syncPendingCountRef.current[id] = (syncPendingCountRef.current[id] || 0) + 1;
      setRowSyncState(id, 'syncing');
    },
    [setRowSyncState]
  );

  const endRowSync = useCallback(
    (id: string, failed = false) => {
      const remaining = Math.max(0, (syncPendingCountRef.current[id] || 1) - 1);
      if (remaining > 0) {
        syncPendingCountRef.current[id] = remaining;
        setRowSyncState(id, 'syncing');
      } else {
        delete syncPendingCountRef.current[id];
        setRowSyncState(id, failed ? 'failed' : null);
      }
    },
    [setRowSyncState]
  );

  const enqueueSync = useCallback((task: () => Promise<void>) => {
    const next = syncQueueRef.current.then(task, task);
    syncQueueRef.current = next.catch(() => {});
    return next;
  }, []);

  const commitCases = useCallback((updater: (prev: OnlineCustomerCase[]) => OnlineCustomerCase[]) => {
    const next = updater(casesRef.current);
    casesRef.current = next;
    setCases(next);
    saveCachedCases(next);
    return next;
  }, []);

  // Inline states
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
  const [missingImageColumnSql, setMissingImageColumnSql] = useState<boolean>(false);
  const [copiedSql, setCopiedSql] = useState<boolean>(false);

  // Add / Edit Modal state (editingCase === null => Create mode, non-null => Edit mode)
  const [isFormModalOpen, setIsFormModalOpen] = useState<boolean>(false);
  const [editingCase, setEditingCase] = useState<OnlineCustomerCase | null>(null);
  const [formTabType, setFormTabType] = useState<OnlineCustomerCaseTabType>('daily');
  const [formDate, setFormDate] = useState<string>(() => getTodayBangkokIso());
  const [formPlatform, setFormPlatform] = useState<OnlineCustomerCasePlatform>('Shopee');
  const [formOrderNumber, setFormOrderNumber] = useState<string>('');
  const [formNote, setFormNote] = useState<string>('');
  const [formStatus, setFormStatus] = useState<OnlineCustomerCaseStatus>('กำลังแก้ไข');
  const [formExistingImageUrls, setFormExistingImageUrls] = useState<string[]>([]);
  const [formPendingPhotos, setFormPendingPhotos] = useState<PendingLocalPhoto[]>([]);
  const [isFormUploading, setIsFormUploading] = useState<boolean>(false);
  const [formUploadStatus, setFormUploadStatus] = useState<string>('');
  const formFileInputRef = useRef<HTMLInputElement | null>(null);

  // Fullscreen Lightbox Viewer state
  const [lightboxState, setLightboxState] = useState<{
    caseNumber: string;
    caseDate: string;
    createdAt?: string;
    platform?: string;
    images: string[];
    index: number;
  } | null>(null);

  // Move / Forward Case Modal state (between Daily, Pending Fix, and Complaint)
  const [movingCase, setMovingCase] = useState<OnlineCustomerCase | null>(null);
  const [moveTargetTab, setMoveTargetTab] = useState<OnlineCustomerCaseTabType>('pending_fix');
  const [moveTargetStatus, setMoveTargetStatus] = useState<OnlineCustomerCaseStatus>('กำลังแก้ไข');
  const [moveExtraNote, setMoveExtraNote] = useState<string>('');

  // Delete Confirmation Modal state
  const [deletingCase, setDeletingCase] = useState<OnlineCustomerCase | null>(null);

  // Revoke object URLs safely on unmount
  const quickPendingPhotosRef = useRef<PendingLocalPhoto[]>(quickPendingPhotos);
  quickPendingPhotosRef.current = quickPendingPhotos;
  const formPendingPhotosRef = useRef<PendingLocalPhoto[]>(formPendingPhotos);
  formPendingPhotosRef.current = formPendingPhotos;

  useEffect(() => {
    return () => {
      for (const p of quickPendingPhotosRef.current) URL.revokeObjectURL(p.previewUrl);
      for (const p of formPendingPhotosRef.current) URL.revokeObjectURL(p.previewUrl);
    };
  }, []);

  // Keyboard shortcuts for Lightbox Viewer (Escape, Left, Right)
  useEffect(() => {
    if (!lightboxState) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setLightboxState(null);
      } else if (ev.key === 'ArrowLeft') {
        setLightboxState((prev) =>
          prev && prev.images.length > 1
            ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length }
            : prev
        );
      } else if (ev.key === 'ArrowRight') {
        setLightboxState((prev) =>
          prev && prev.images.length > 1
            ? { ...prev, index: (prev.index + 1) % prev.images.length }
            : prev
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxState]);

  const handleSelectQuickPhotos = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      onShowToast?.('error', 'ไฟล์ไม่ถูกต้อง', 'กรุณาเลือกไฟล์รูปภาพเท่านั้น (.jpg, .png, .webp)');
      return;
    }
    const remaining = MAX_CASE_PHOTOS - quickPendingPhotos.length;
    if (remaining <= 0) {
      onShowToast?.('info', 'แนบครบ 3 รูปแล้ว', 'สามารถแนบรูปภาพได้สูงสุด 3 รูปต่อเคส');
      return;
    }
    const accepted = imageFiles.slice(0, remaining).map((file) => ({
      id: `qphoto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    if (imageFiles.length > remaining) {
      onShowToast?.(
        'info',
        `เลือกได้สูงสุด ${MAX_CASE_PHOTOS} รูป`,
        `เพิ่มรูปภาพให้ ${accepted.length} รูปแรกตามโควต้าที่เหลือ`
      );
    }
    setQuickPendingPhotos((prev) => [...prev, ...accepted].slice(0, MAX_CASE_PHOTOS));
  };

  const handleRemoveQuickPhoto = (photoId: string) => {
    setQuickPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== photoId);
    });
  };

  const handleSelectFormPhotos = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      onShowToast?.('error', 'ไฟล์ไม่ถูกต้อง', 'กรุณาเลือกไฟล์รูปภาพเท่านั้น (.jpg, .png, .webp)');
      return;
    }
    const currentTotal = formExistingImageUrls.length + formPendingPhotos.length;
    const remaining = MAX_CASE_PHOTOS - currentTotal;
    if (remaining <= 0) {
      onShowToast?.('info', 'แนบครบ 3 รูปแล้ว', 'สามารถแนบรูปภาพได้สูงสุด 3 รูปต่อเคส');
      return;
    }
    const accepted = imageFiles.slice(0, remaining).map((file) => ({
      id: `fphoto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    if (imageFiles.length > remaining) {
      onShowToast?.(
        'info',
        `เลือกได้สูงสุด ${MAX_CASE_PHOTOS} รูป`,
        `เพิ่มรูปภาพให้ ${accepted.length} รูปแรกตามโควต้าที่เหลือ`
      );
    }
    setFormPendingPhotos((prev) => [...prev, ...accepted].slice(0, MAX_CASE_PHOTOS - formExistingImageUrls.length));
  };

  const handleRemoveFormExistingPhoto = (urlToRemove: string) => {
    // นำออกจากรายการเคสเท่านั้น คงไฟล์เดิมไว้ใน Google Drive
    setFormExistingImageUrls((prev) => prev.filter((u) => u !== urlToRemove));
  };

  const handleRemoveFormPendingPhoto = (photoId: string) => {
    setFormPendingPhotos((prev) => {
      const target = prev.find((p) => p.id === photoId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== photoId);
    });
  };

  const handleCloseFormModal = () => {
    if (isFormUploading) return;
    for (const p of formPendingPhotos) URL.revokeObjectURL(p.previewUrl);
    setFormPendingPhotos([]);
    setFormExistingImageUrls([]);
    setFormUploadStatus('');
    setIsFormModalOpen(false);
    setEditingCase(null);
  };

  const handleCopySqlHelper = async () => {
    try {
      await navigator.clipboard.writeText(ONLINE_CUSTOMER_CASES_IMAGE_COLUMN_SQL);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 1800);
      onShowToast?.('success', 'คัดลอกคำสั่ง SQL แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
    } catch {
      // ignore clipboard errors
    }
  };

  // Load cases from Supabase (when active) or Google Sheets (preserves any local unsynced/failed rows)
  const loadCases = useCallback(
    async (forceRefresh = false) => {
      const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
      isSupabasePrimaryRef.current = useSupabase;
      if (!dbSpreadsheetId && !useSupabase) {
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }
      if (forceRefresh) setIsRefreshing(true);
      else setIsLoading(true);
      setLoadError(null);

      try {
        const fetched = await fetchOnlineCustomerCasesFromSheet(dbSpreadsheetId);
        const pendingMap = syncStateByIdRef.current;
        const mergedMap = new Map<string, OnlineCustomerCase>();
        for (const row of fetched) {
          mergedMap.set(row.id, row);
        }
        for (const localRow of casesRef.current) {
          if (pendingMap[localRow.id]) {
            mergedMap.set(localRow.id, localRow);
          }
        }
        const sorted = sortCasesDesc(Array.from(mergedMap.values()));
        casesRef.current = sorted;
        setCases(sorted);
        saveCachedCases(sorted);
        if (forceRefresh) {
          onShowToast?.(
            'success',
            'อัปเดตข้อมูลสำเร็จ',
            `โหลดรายการเคสลูกค้าทั้งหมด ${sorted.length.toLocaleString('th-TH')} เคสแล้ว`
          );
        }
      } catch (err: any) {
        setLoadError(err?.message || 'ไม่สามารถโหลดข้อมูลเคสลูกค้าได้');
        if (forceRefresh) {
          onShowToast?.(
            'error',
            'โหลดข้อมูลไม่สำเร็จ',
            err?.message || 'ไม่สามารถเชื่อมต่อฐานข้อมูลเคสลูกค้าได้'
          );
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [dbSpreadsheetId, onShowToast]
  );

  useEffect(() => {
    void loadCases(false);
  }, [loadCases]);

  // Realtime cross-device updates from Supabase (`online_customer_cases`)
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    void isSupabaseOnlineOpsPrimaryActive().then((isPrimary) => {
      if (!active || !isPrimary) return;
      unsubscribe = subscribeOnlineOpsRealtime({
        onCustomerCaseEvent: (eventType, record, deletedId) => {
          if (!active) return;
          const pendingMap = syncStateByIdRef.current;
          if (eventType === 'DELETE' && deletedId) {
            if (pendingMap[deletedId]) return;
            setCases((prev) => {
              const next = prev.filter((c) => c.id !== deletedId);
              casesRef.current = next;
              saveCachedCases(next);
              return next;
            });
            return;
          }
          if (record && record.id) {
            if (pendingMap[record.id]) return;
            setCases((prev) => {
              const map = new Map<string, OnlineCustomerCase>();
              for (const item of prev) map.set(item.id, item);
              map.set(record.id, record);
              const next = sortCasesDesc(Array.from(map.values()));
              casesRef.current = next;
              saveCachedCases(next);
              return next;
            });
          }
        },
      });
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Tab counts & status breakdown
  const tabCounts = useMemo(() => {
    let daily = 0;
    let pendingFix = 0;
    let complaint = 0;
    let openCount = 0;
    let resolvedCount = 0;

    for (const c of cases) {
      if (c.tabType === 'pending_fix') {
        pendingFix += 1;
        if (c.status === 'แก้ไขสำเร็จ') resolvedCount += 1;
        else openCount += 1;
      } else if (c.tabType === 'complaint') {
        complaint += 1;
        if (c.status === 'แก้ไขสำเร็จ') resolvedCount += 1;
        else openCount += 1;
      } else {
        daily += 1;
      }
    }
    return { daily, pendingFix, complaint, openCount, resolvedCount };
  }, [cases]);

  const isActionableTab = hasCaseStatusColumn(activeSubTab);
  const activeTabTotalCount =
    activeSubTab === 'daily'
      ? tabCounts.daily
      : activeSubTab === 'pending_fix'
      ? tabCounts.pendingFix
      : tabCounts.complaint;

  // Shared filter matcher
  const matchesCommonFilters = useCallback(
    (c: OnlineCustomerCase) => {
      if (startDate && c.caseDate && c.caseDate < startDate) return false;
      if (endDate && c.caseDate && c.caseDate > endDate) return false;
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${c.caseNumber} ${c.orderNumber} ${c.note} ${c.platform} ${c.status} ${formatThaiWorkDate(c.caseDate)} ${c.createdBy}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [startDate, endDate, platformFilter, searchQuery]
  );

  // Filtered rows for active tab
  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (c.tabType !== activeSubTab) return false;
      if (!matchesCommonFilters(c)) return false;
      if (isActionableTab && statusFilter !== 'all' && c.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [cases, activeSubTab, isActionableTab, matchesCommonFilters, statusFilter]);

  const isTodayOnlyFilter = startDate === todayIso && endDate === todayIso;
  const isAllDatesFilter = !startDate && !endDate;
  const hasSecondaryFilters = Boolean(
    platformFilter !== 'all' ||
      (isActionableTab && statusFilter !== 'all') ||
      searchQuery.trim()
  );
  const hasActiveFilters = Boolean(hasSecondaryFilters || !isTodayOnlyFilter);

  const handleResetFilters = () => {
    setStartDate(todayIso);
    setEndDate(todayIso);
    setPlatformFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const handleShowTodayOnly = () => {
    setStartDate(todayIso);
    setEndDate(todayIso);
  };

  const handleShowAllDates = () => {
    setStartDate('');
    setEndDate('');
  };

  // Preview next auto case number for Quick-Add Bar & Edit Modal
  const nextQuickCaseNumber = useMemo(
    () => generateNextCaseNumber(cases, quickDate),
    [cases, quickDate]
  );

  const previewCaseNumber = useMemo(() => {
    if (editingCase) return editingCase.caseNumber;
    return generateNextCaseNumber(cases, formDate);
  }, [editingCase, cases, formDate]);

  // Focus Quick-Add Order input
  const focusQuickAddInput = useCallback(() => {
    requestAnimationFrame(() => {
      quickOrderInputRef.current?.focus();
    });
  }, []);

  // Instant Quick-Add Submit (Zero-wait Optimistic UI when no photos; Drive upload when photos attached)
  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isQuickUploading) return;

    const cleanDate = normalizeWorkDateIso(quickDate) || getTodayBangkokIso();
    const cleanOrder = quickOrderNumber.trim();
    const cleanNote = quickNote.trim();

    if (!cleanOrder && !cleanNote && quickPendingPhotos.length === 0) {
      onShowToast?.('error', 'กรุณากรอกข้อมูล', 'กรุณาระบุเลขคำสั่งซื้อ โน๊ต หรือแนบรูปภาพอย่างน้อย 1 รายการ');
      focusQuickAddInput();
      return;
    }

    const nowIso = new Date().toISOString();
    const actorName = currentUser?.name || 'เจ้าหน้าที่';
    const nextCaseNumber = generateNextCaseNumber(casesRef.current, cleanDate);

    let uploadedUrls: string[] = [];
    if (quickPendingPhotos.length > 0) {
      setIsQuickUploading(true);
      const workingPhotos = [...quickPendingPhotos];
      try {
        for (let i = 0; i < workingPhotos.length; i++) {
          const item = workingPhotos[i];
          if (item.uploadedUrl) {
            uploadedUrls.push(item.uploadedUrl);
            continue;
          }
          setQuickUploadStatus(`กำลังอัปโหลดรูป ${i + 1}/${workingPhotos.length}...`);
          const res = await uploadCustomerCasePhotoToDrive(item.file, {
            caseNumber: nextCaseNumber,
            caseDate: cleanDate,
            slotNumber: i + 1,
            recordedBy: actorName,
          });
          const resolvedUrl = res.webViewLink || res.thumbnailUrl;
          workingPhotos[i] = { ...item, uploadedUrl: resolvedUrl };
          uploadedUrls.push(resolvedUrl);
        }
      } catch (err: any) {
        // เก็บ URL รูปที่อัปโหลดสำเร็จแล้วไว้เพื่อไม่ให้อัปโหลดซ้ำเมื่อกดลองใหม่
        setQuickPendingPhotos(workingPhotos);
        setIsQuickUploading(false);
        setQuickUploadStatus('');
        onShowToast?.(
          'error',
          'อัปโหลดรูปลง Google Drive ไม่สำเร็จ',
          err?.message || 'กรุณาตรวจสอบการเชื่อมต่อแล้วกดบันทึกเคสอีกครั้ง'
        );
        return;
      } finally {
        setIsQuickUploading(false);
        setQuickUploadStatus('');
      }
    }

    const created: OnlineCustomerCase = {
      id: createCaseRecordId(),
      caseNumber: nextCaseNumber,
      tabType: 'daily',
      caseDate: cleanDate,
      platform: quickPlatform,
      orderNumber: cleanOrder,
      note: cleanNote,
      status: '',
      imageUrls: uploadedUrls.slice(0, MAX_CASE_PHOTOS),
      createdAt: nowIso,
      createdBy: actorName,
      updatedAt: nowIso,
      updatedBy: actorName,
    };

    // 1. Update UI + local cache immediately
    commitCases((prev) => sortCasesDesc([created, ...prev]));

    // Ensure the active date filter window includes the newly created case so it is visible immediately
    if (startDate && cleanDate < startDate) setStartDate(cleanDate);
    if (endDate && cleanDate > endDate) setEndDate(cleanDate);

    // 2. Keep quickDate and quickPlatform; clear orderNumber, note & photos, refocus
    for (const p of quickPendingPhotos) URL.revokeObjectURL(p.previewUrl);
    setQuickPendingPhotos([]);
    setQuickOrderNumber('');
    setQuickNote('');
    focusQuickAddInput();

    if (uploadedUrls.length > 0) {
      onShowToast?.(
        'success',
        'บันทึกเคสพร้อมรูปภาพแล้ว',
        `${created.caseNumber} · อัปโหลด ${uploadedUrls.length} รูปไปยังโฟลเดอร์ ${cleanDate.slice(0, 7)}/${created.caseNumber}`
      );
    }

    logAuditEvent({
      module: 'online',
      action: 'CREATE',
      entityType: 'customer_case',
      entityId: created.caseNumber,
      entityLabel: `${created.caseNumber} (${created.platform})`,
      summary: `สร้างเคสลูกค้าใหม่ ${created.caseNumber} (${CASE_TAB_LABELS[created.tabType]}) แพลตฟอร์ม ${created.platform}${created.orderNumber ? ` · #${created.orderNumber}` : ''}${uploadedUrls.length > 0 ? ` · แนบ ${uploadedUrls.length} รูป` : ''}`,
      source: 'OnlineCustomerCasesView',
    });

    // 3. Queue background sync in FIFO order
    if (dbSpreadsheetId || isSupabasePrimaryRef.current) {
      beginRowSync(created.id);
      void enqueueSync(async () => {
        try {
          await appendOnlineCustomerCaseToSheet(dbSpreadsheetId, created);
          endRowSync(created.id, false);
        } catch (err: any) {
          endRowSync(created.id, true);
          if (isMissingCustomerCaseImageUrlsColumnError(err)) {
            setMissingImageColumnSql(true);
          }
          onShowToast?.(
            'error',
            `ซิงก์เคส ${created.caseNumber} ไม่สำเร็จ`,
            err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่อส่งขึ้นฐานข้อมูลอีกครั้ง'
          );
        }
      });
    }
  };

  // Retry failed background sync (uses update-or-append so it never creates duplicate rows)
  const handleRetrySync = (item: OnlineCustomerCase) => {
    if ((!dbSpreadsheetId && !isSupabasePrimaryRef.current) || syncStateByIdRef.current[item.id] === 'syncing') return;
    beginRowSync(item.id);
    void enqueueSync(async () => {
      try {
        await updateOnlineCustomerCaseInSheet(dbSpreadsheetId, item);
        endRowSync(item.id, false);
        setMissingImageColumnSql(false);
        onShowToast?.('success', 'ส่งข้อมูลสำเร็จ', `ซิงก์เคส ${item.caseNumber} ขึ้นฐานข้อมูลแล้ว`);
      } catch (err: any) {
        endRowSync(item.id, true);
        if (isMissingCustomerCaseImageUrlsColumnError(err)) {
          setMissingImageColumnSql(true);
        }
        onShowToast?.(
          'error',
          `ซิงก์เคส ${item.caseNumber} ไม่สำเร็จ`,
          err?.message || 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ กรุณาลองใหม่อีกครั้ง'
        );
      }
    });
  };

  // Open Create Case Modal (from any tab)
  const handleOpenCreateModal = () => {
    for (const p of formPendingPhotos) URL.revokeObjectURL(p.previewUrl);
    setEditingCase(null);
    setFormTabType(activeSubTab);
    setFormDate(getTodayBangkokIso());
    setFormPlatform(quickPlatform);
    setFormOrderNumber('');
    setFormNote('');
    setFormStatus('กำลังแก้ไข');
    setFormExistingImageUrls([]);
    setFormPendingPhotos([]);
    setFormUploadStatus('');
    setIsFormModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (item: OnlineCustomerCase) => {
    for (const p of formPendingPhotos) URL.revokeObjectURL(p.previewUrl);
    setEditingCase(item);
    setFormTabType(item.tabType);
    setFormDate(normalizeWorkDateIso(item.caseDate) || getTodayBangkokIso());
    setFormPlatform(item.platform);
    setFormOrderNumber(item.orderNumber || '');
    setFormNote(item.note || '');
    setFormStatus((item.status as OnlineCustomerCaseStatus) || 'กำลังแก้ไข');
    setFormExistingImageUrls(normalizeCustomerCaseImageUrls(item.imageUrls));
    setFormPendingPhotos([]);
    setFormUploadStatus('');
    setIsFormModalOpen(true);
  };

  // Save Create or Edit Modal (Drive photo upload + Optimistic + FIFO background sync)
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isFormUploading) return;

    const cleanDate = normalizeWorkDateIso(formDate) || getTodayBangkokIso();
    const cleanOrder = formOrderNumber.trim();
    const cleanNote = formNote.trim();
    const totalImages = formExistingImageUrls.length + formPendingPhotos.length;

    if (!cleanOrder && !cleanNote && totalImages === 0) {
      onShowToast?.('error', 'กรุณากรอกข้อมูล', 'กรุณาระบุเลขคำสั่งซื้อ โน๊ต หรือแนบรูปภาพอย่างน้อย 1 รายการ');
      return;
    }

    const nowIso = new Date().toISOString();
    const actorName = currentUser?.name || 'เจ้าหน้าที่';
    const isEditMode = Boolean(editingCase);
    const targetCaseNumber = editingCase
      ? editingCase.caseNumber
      : generateNextCaseNumber(casesRef.current, cleanDate);

    const newlyUploadedUrls: string[] = [];
    if (formPendingPhotos.length > 0) {
      setIsFormUploading(true);
      const workingPhotos = [...formPendingPhotos];
      try {
        for (let i = 0; i < workingPhotos.length; i++) {
          const item = workingPhotos[i];
          if (item.uploadedUrl) {
            newlyUploadedUrls.push(item.uploadedUrl);
            continue;
          }
          setFormUploadStatus(`กำลังอัปโหลดรูป ${i + 1}/${workingPhotos.length}...`);
          const slotNumber = Math.min(MAX_CASE_PHOTOS, formExistingImageUrls.length + i + 1);
          const res = await uploadCustomerCasePhotoToDrive(item.file, {
            caseNumber: targetCaseNumber,
            caseDate: cleanDate,
            slotNumber,
            recordedBy: actorName,
          });
          const resolvedUrl = res.webViewLink || res.thumbnailUrl;
          workingPhotos[i] = { ...item, uploadedUrl: resolvedUrl };
          newlyUploadedUrls.push(resolvedUrl);
        }
      } catch (err: any) {
        setFormPendingPhotos(workingPhotos);
        setIsFormUploading(false);
        setFormUploadStatus('');
        onShowToast?.(
          'error',
          'อัปโหลดรูปลง Google Drive ไม่สำเร็จ',
          err?.message || 'กรุณาตรวจสอบการเชื่อมต่อแล้วกดบันทึกอีกครั้ง'
        );
        return;
      } finally {
        setIsFormUploading(false);
        setFormUploadStatus('');
      }
    }

    const finalImageUrls = [...formExistingImageUrls, ...newlyUploadedUrls].slice(0, MAX_CASE_PHOTOS);

    for (const p of formPendingPhotos) URL.revokeObjectURL(p.previewUrl);
    setFormPendingPhotos([]);

    if (isEditMode && editingCase) {
      const updated: OnlineCustomerCase = {
        ...editingCase,
        tabType: formTabType,
        caseDate: cleanDate,
        platform: formPlatform,
        orderNumber: cleanOrder,
        note: cleanNote,
        status: hasCaseStatusColumn(formTabType) ? formStatus : '',
        imageUrls: finalImageUrls,
        updatedAt: nowIso,
        updatedBy: actorName,
      };

      commitCases((prev) => sortCasesDesc(prev.map((c) => (c.id === updated.id ? updated : c))));
      setActiveSubTab(formTabType);
      setIsFormModalOpen(false);
      setEditingCase(null);
      setFormExistingImageUrls([]);
      onShowToast?.(
        'success',
        'บันทึกการแก้ไขแล้ว',
        newlyUploadedUrls.length > 0
          ? `อัปเดตเคส ${updated.caseNumber} และอัปโหลดรูปใหม่ ${newlyUploadedUrls.length} รูปเรียบร้อย`
          : `อัปเดตเคส ${updated.caseNumber} เรียบร้อย`
      );
      logAuditEvent({
        module: 'online',
        action: 'UPDATE',
        entityType: 'customer_case',
        entityId: updated.caseNumber,
        entityLabel: `${updated.caseNumber} (${updated.platform})`,
        summary: `แก้ไขเคสลูกค้า ${updated.caseNumber} (${CASE_TAB_LABELS[updated.tabType]})`,
        changes: computeAuditDiff(editingCase as any, updated as any, [
          'tabType',
          'caseDate',
          'platform',
          'orderNumber',
          'note',
          'status',
          'imageUrls',
        ]),
        source: 'OnlineCustomerCasesView',
      });

      if (dbSpreadsheetId || isSupabasePrimaryRef.current) {
        beginRowSync(updated.id);
        void enqueueSync(async () => {
          try {
            await updateOnlineCustomerCaseInSheet(dbSpreadsheetId, updated);
            endRowSync(updated.id, false);
          } catch (err: any) {
            endRowSync(updated.id, true);
            if (isMissingCustomerCaseImageUrlsColumnError(err)) {
              setMissingImageColumnSql(true);
            }
            onShowToast?.(
              'error',
              `ซิงก์การแก้ไข ${updated.caseNumber} ไม่สำเร็จ`,
              err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่อส่งขึ้นฐานข้อมูลอีกครั้ง'
            );
          }
        });
      }
      return;
    }

    // Create new case from Modal
    const created: OnlineCustomerCase = {
      id: createCaseRecordId(),
      caseNumber: targetCaseNumber,
      tabType: formTabType,
      caseDate: cleanDate,
      platform: formPlatform,
      orderNumber: cleanOrder,
      note: cleanNote,
      status: hasCaseStatusColumn(formTabType) ? formStatus : '',
      imageUrls: finalImageUrls,
      createdAt: nowIso,
      createdBy: actorName,
      updatedAt: nowIso,
      updatedBy: actorName,
    };

    commitCases((prev) => sortCasesDesc([created, ...prev]));
    if (startDate && cleanDate < startDate) setStartDate(cleanDate);
    if (endDate && cleanDate > endDate) setEndDate(cleanDate);
    setActiveSubTab(formTabType);
    setIsFormModalOpen(false);
    setFormExistingImageUrls([]);
    onShowToast?.(
      'success',
      'บันทึกเคสใหม่แล้ว',
      finalImageUrls.length > 0
        ? `${created.caseNumber} · อัปโหลด ${finalImageUrls.length} รูปไปยังโฟลเดอร์ ${cleanDate.slice(0, 7)}/${created.caseNumber}`
        : `เพิ่มเคส ${created.caseNumber} เรียบร้อย`
    );
    logAuditEvent({
      module: 'online',
      action: 'CREATE',
      entityType: 'customer_case',
      entityId: created.caseNumber,
      entityLabel: `${created.caseNumber} (${created.platform})`,
      summary: `สร้างเคสลูกค้าใหม่ ${created.caseNumber} (${CASE_TAB_LABELS[created.tabType]}) แพลตฟอร์ม ${created.platform}${created.orderNumber ? ` · #${created.orderNumber}` : ''}${finalImageUrls.length > 0 ? ` · แนบ ${finalImageUrls.length} รูป` : ''}`,
      source: 'OnlineCustomerCasesView',
    });

    if (dbSpreadsheetId || isSupabasePrimaryRef.current) {
      beginRowSync(created.id);
      void enqueueSync(async () => {
        try {
          await appendOnlineCustomerCaseToSheet(dbSpreadsheetId, created);
          endRowSync(created.id, false);
        } catch (err: any) {
          endRowSync(created.id, true);
          if (isMissingCustomerCaseImageUrlsColumnError(err)) {
            setMissingImageColumnSql(true);
          }
          onShowToast?.(
            'error',
            `ซิงก์เคส ${created.caseNumber} ไม่สำเร็จ`,
            err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่อส่งขึ้นฐานข้อมูลอีกครั้ง'
          );
        }
      });
    }
  };

  // Inline Status Update in Tab 2 (Optimistic + FIFO background sync + rollback on failure)
  const handleInlineStatusChange = (
    item: OnlineCustomerCase,
    nextStatus: OnlineCustomerCaseStatus
  ) => {
    if (!canEdit || item.status === nextStatus) return;

    const prevItem = item;
    const updated: OnlineCustomerCase = {
      ...item,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'เจ้าหน้าที่',
    };

    commitCases((prev) => prev.map((c) => (c.id === item.id ? updated : c)));

    logAuditEvent({
      module: 'online',
      action: 'STATUS_CHANGE',
      entityType: 'customer_case',
      entityId: updated.caseNumber,
      entityLabel: `${updated.caseNumber} (${CASE_TAB_LABELS[updated.tabType]})`,
      summary: `เปลี่ยนสถานะเคส ${updated.caseNumber} จาก "${prevItem.status || '-'}" → "${nextStatus}"`,
      changes: {
        status: { before: prevItem.status || '-', after: nextStatus },
      },
      source: 'OnlineCustomerCasesView',
    });

    if (!dbSpreadsheetId && !isSupabasePrimaryRef.current) {
      onShowToast?.('success', 'อัปเดตสถานะแล้ว', `${updated.caseNumber} → ${nextStatus}`);
      return;
    }

    beginRowSync(item.id);
    void enqueueSync(async () => {
      try {
        await updateOnlineCustomerCaseInSheet(dbSpreadsheetId, updated);
        endRowSync(item.id, false);
        onShowToast?.('success', 'อัปเดตสถานะแล้ว', `${updated.caseNumber} → ${nextStatus}`);
      } catch (err: any) {
        if (isMissingCustomerCaseImageUrlsColumnError(err)) {
          setMissingImageColumnSql(true);
          endRowSync(item.id, true);
        } else {
          commitCases((prev) => prev.map((c) => (c.id === item.id ? prevItem : c)));
          endRowSync(item.id, false);
        }
        onShowToast?.(
          'error',
          'เปลี่ยนสถานะไม่สำเร็จ',
          err?.message || 'ไม่สามารถบันทึกสถานะลงฐานข้อมูลได้'
        );
      }
    });
  };

  // Open Move / Forward Case Modal
  const handleOpenMoveModal = (item: OnlineCustomerCase) => {
    const defaultTarget: OnlineCustomerCaseTabType =
      item.tabType === 'daily'
        ? 'pending_fix'
        : item.tabType === 'pending_fix'
        ? 'complaint'
        : 'pending_fix';
    setMovingCase(item);
    setMoveTargetTab(defaultTarget);
    setMoveTargetStatus((item.status as OnlineCustomerCaseStatus) || 'กำลังแก้ไข');
    setMoveExtraNote('');
  };

  // Confirm Move / Forward Case (Optimistic + FIFO background sync)
  const handleConfirmMoveCase = () => {
    if (!canEdit || !movingCase) return;

    const targetTab: OnlineCustomerCaseTabType = moveTargetTab;
    if (targetTab === movingCase.tabType) {
      setMovingCase(null);
      return;
    }

    const extra = moveExtraNote.trim();
    const combinedNote = extra
      ? movingCase.note
        ? `${movingCase.note}\n${extra}`
        : extra
      : movingCase.note;

    const updated: OnlineCustomerCase = {
      ...movingCase,
      tabType: targetTab,
      status: hasCaseStatusColumn(targetTab) ? moveTargetStatus : '',
      note: combinedNote,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'เจ้าหน้าที่',
    };

    commitCases((prev) => sortCasesDesc(prev.map((c) => (c.id === updated.id ? updated : c))));
    setMovingCase(null);
    setMoveExtraNote('');
    setActiveSubTab(targetTab);
    onShowToast?.(
      'success',
      `ส่งต่อไปแท็บ "${CASE_TAB_LABELS[targetTab]}" แล้ว`,
      `เคส ${updated.caseNumber} ย้ายเรียบร้อยโดยคงเลขที่เคสเดิม`
    );
    logAuditEvent({
      module: 'online',
      action: 'TRANSFER',
      entityType: 'customer_case',
      entityId: updated.caseNumber,
      entityLabel: `${updated.caseNumber} (${updated.platform})`,
      summary: `ส่งต่อเคส ${updated.caseNumber} จาก "${CASE_TAB_LABELS[movingCase.tabType]}" → "${CASE_TAB_LABELS[targetTab]}"`,
      changes: {
        tabType: { before: CASE_TAB_LABELS[movingCase.tabType], after: CASE_TAB_LABELS[targetTab] },
        ...(updated.status !== movingCase.status
          ? { status: { before: movingCase.status || '-', after: updated.status || '-' } }
          : {}),
      },
      source: 'OnlineCustomerCasesView',
    });

    if (dbSpreadsheetId || isSupabasePrimaryRef.current) {
      beginRowSync(updated.id);
      void enqueueSync(async () => {
        try {
          await updateOnlineCustomerCaseInSheet(dbSpreadsheetId, updated);
          endRowSync(updated.id, false);
        } catch (err: any) {
          endRowSync(updated.id, true);
          if (isMissingCustomerCaseImageUrlsColumnError(err)) {
            setMissingImageColumnSql(true);
          }
          onShowToast?.(
            'error',
            `ซิงก์การย้ายเคส ${updated.caseNumber} ไม่สำเร็จ`,
            err?.message || 'กดปุ่ม "ส่งใหม่" ที่รายการเพื่ออัปเดตขึ้นฐานข้อมูลอีกครั้ง'
          );
        }
      });
    }
  };

  // Confirm Delete Case (Optimistic + FIFO background sync + restore on failure)
  const handleConfirmDelete = () => {
    if (!canDelete || !deletingCase) return;
    const targetCase = deletingCase;
    commitCases((prev) => prev.filter((c) => c.id !== targetCase.id));
    delete syncPendingCountRef.current[targetCase.id];
    setRowSyncState(targetCase.id, null);
    setDeletingCase(null);
    onShowToast?.('success', 'ลบเคสสำเร็จ', `ลบเลขที่เคส ${targetCase.caseNumber} ออกจากระบบแล้ว`);
    logAuditEvent({
      module: 'online',
      action: 'DELETE',
      entityType: 'customer_case',
      entityId: targetCase.caseNumber,
      entityLabel: `${targetCase.caseNumber} (${CASE_TAB_LABELS[targetCase.tabType]})`,
      summary: `ลบเคสลูกค้า ${targetCase.caseNumber} (${CASE_TAB_LABELS[targetCase.tabType]} · ${targetCase.platform})`,
      source: 'OnlineCustomerCasesView',
    });

    if (dbSpreadsheetId || isSupabasePrimaryRef.current) {
      void enqueueSync(async () => {
        try {
          await deleteOnlineCustomerCaseFromSheet(dbSpreadsheetId, targetCase.id);
        } catch (err: any) {
          commitCases((prev) => {
            if (prev.some((c) => c.id === targetCase.id)) return prev;
            return sortCasesDesc([targetCase, ...prev]);
          });
          onShowToast?.(
            'error',
            `ลบเคส ${targetCase.caseNumber} ไม่สำเร็จ`,
            err?.message || 'ไม่สามารถลบข้อมูลจากฐานข้อมูลได้ ระบบคืนค่ารายการให้แล้ว'
          );
        }
      });
    }
  };

  // Copy order number helper
  const handleCopyText = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  // Export Excel (.xlsx) with 3 worksheets (active tab first)
  const handleExportExcel = async () => {
    if (isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const XLSX = await import('xlsx');

      const dailyExportList = cases.filter(
        (c) => c.tabType === 'daily' && matchesCommonFilters(c)
      );
      const pendingExportList = cases.filter(
        (c) =>
          c.tabType === 'pending_fix' &&
          matchesCommonFilters(c) &&
          (statusFilter === 'all' || c.status === statusFilter)
      );
      const complaintExportList = cases.filter(
        (c) =>
          c.tabType === 'complaint' &&
          matchesCommonFilters(c) &&
          (statusFilter === 'all' || c.status === statusFilter)
      );

      if (
        dailyExportList.length === 0 &&
        pendingExportList.length === 0 &&
        complaintExportList.length === 0
      ) {
        onShowToast?.('info', 'ไม่มีข้อมูลสำหรับส่งออก', 'ไม่พบเคสที่ตรงกับเงื่อนไขฟิลเตอร์ปัจจุบัน');
        return;
      }

      const dailySheetRows = dailyExportList.map((c, idx) => {
        const imgs = normalizeCustomerCaseImageUrls(c.imageUrls);
        return {
          'ลำดับ': idx + 1,
          'เลขที่เคส': c.caseNumber,
          'วันที่': formatThaiWorkDate(c.caseDate),
          'เวลาบันทึก': formatThaiRecordedTime(c.createdAt),
          'แพลตฟอร์ม': c.platform,
          'เลขคำสั่งซื้อ': c.orderNumber || '-',
          'โน๊ต': c.note || '-',
          'รูปภาพ 1': imgs[0] || '-',
          'รูปภาพ 2': imgs[1] || '-',
          'รูปภาพ 3': imgs[2] || '-',
          'ผู้บันทึก': c.createdBy || '-',
        };
      });

      const mapActionableRows = (list: OnlineCustomerCase[]) =>
        list.map((c, idx) => {
          const imgs = normalizeCustomerCaseImageUrls(c.imageUrls);
          return {
            'ลำดับ': idx + 1,
            'เลขที่เคส': c.caseNumber,
            'วันที่': formatThaiWorkDate(c.caseDate),
            'เวลาบันทึก': formatThaiRecordedTime(c.createdAt),
            'แพลตฟอร์ม': c.platform,
            'เลขคำสั่งซื้อ': c.orderNumber || '-',
            'โน๊ต': c.note || '-',
            'สถานะการดำเนินการ': c.status || 'กำลังแก้ไข',
            'รูปภาพ 1': imgs[0] || '-',
            'รูปภาพ 2': imgs[1] || '-',
            'รูปภาพ 3': imgs[2] || '-',
            'ผู้บันทึก': c.createdBy || '-',
          };
        });

      const wb = XLSX.utils.book_new();

      const buildDailyWs = () => {
        const ws = XLSX.utils.json_to_sheet(
          dailySheetRows.length > 0
            ? dailySheetRows
            : [
                {
                  'ลำดับ': '',
                  'เลขที่เคส': '',
                  'วันที่': '',
                  'เวลาบันทึก': '',
                  'แพลตฟอร์ม': '',
                  'เลขคำสั่งซื้อ': '',
                  'โน๊ต': '',
                  'รูปภาพ 1': '',
                  'รูปภาพ 2': '',
                  'รูปภาพ 3': '',
                  'ผู้บันทึก': '',
                },
              ]
        );
        ws['!cols'] = [
          { wch: 8 },
          { wch: 18 },
          { wch: 14 },
          { wch: 12 },
          { wch: 14 },
          { wch: 24 },
          { wch: 44 },
          { wch: 42 },
          { wch: 42 },
          { wch: 42 },
          { wch: 18 },
        ];
        return ws;
      };

      const buildActionableWs = (list: OnlineCustomerCase[]) => {
        const rows = mapActionableRows(list);
        const ws = XLSX.utils.json_to_sheet(
          rows.length > 0
            ? rows
            : [
                {
                  'ลำดับ': '',
                  'เลขที่เคส': '',
                  'วันที่': '',
                  'เวลาบันทึก': '',
                  'แพลตฟอร์ม': '',
                  'เลขคำสั่งซื้อ': '',
                  'โน๊ต': '',
                  'สถานะการดำเนินการ': '',
                  'รูปภาพ 1': '',
                  'รูปภาพ 2': '',
                  'รูปภาพ 3': '',
                  'ผู้บันทึก': '',
                },
              ]
        );
        ws['!cols'] = [
          { wch: 8 },
          { wch: 18 },
          { wch: 14 },
          { wch: 12 },
          { wch: 14 },
          { wch: 24 },
          { wch: 42 },
          { wch: 18 },
          { wch: 42 },
          { wch: 42 },
          { wch: 42 },
          { wch: 18 },
        ];
        return ws;
      };

      const sheetEntries: Array<{ key: OnlineCustomerCaseTabType; name: string; build: () => any }> = [
        { key: 'daily', name: 'ปัญหารายวัน', build: buildDailyWs },
        { key: 'pending_fix', name: 'ปัญหาที่ต้องแก้', build: () => buildActionableWs(pendingExportList) },
        { key: 'complaint', name: 'เรื่องร้องเรียน', build: () => buildActionableWs(complaintExportList) },
      ];

      // Put currently active tab first in workbook
      const orderedSheets = [
        ...sheetEntries.filter((s) => s.key === activeSubTab),
        ...sheetEntries.filter((s) => s.key !== activeSubTab),
      ];
      for (const sheet of orderedSheets) {
        XLSX.utils.book_append_sheet(wb, sheet.build(), sheet.name);
      }

      const todayStr = getTodayBangkokIso();
      XLSX.writeFile(wb, `บันทึกเคสลูกค้า_${todayStr}.xlsx`);
      logAuditEvent({
        module: 'online',
        action: 'EXPORT',
        entityType: 'customer_case',
        entityId: todayStr,
        entityLabel: `บันทึกเคสลูกค้า_${todayStr}.xlsx`,
        summary: `ส่งออก Excel เคสลูกค้า (รายวัน ${dailyExportList.length} · ต้องแก้ ${pendingExportList.length} · ร้องเรียน ${complaintExportList.length})`,
        source: 'OnlineCustomerCasesView',
      });
      onShowToast?.(
        'success',
        'ส่งออก Excel สำเร็จ',
        `ส่งออก ปัญหารายวัน ${dailyExportList.length} · ปัญหาที่ต้องแก้ ${pendingExportList.length} · เรื่องร้องเรียน ${complaintExportList.length} เคส`
      );
    } catch (err: any) {
      onShowToast?.(
        'error',
        'ส่งออก Excel ไม่สำเร็จ',
        err?.message || 'เกิดข้อผิดพลาดในการสร้างไฟล์ Excel'
      );
    } finally {
      setIsExportingExcel(false);
    }
  };

  return (
    <div className="space-y-4 pb-20">
      {/* 1. Header Bar (Single-Elevation Card, Unboxed Metadata) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <ClipboardList className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight truncate">
                บันทึกเคสลูกค้า
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>ปัญหารายวัน {tabCounts.daily.toLocaleString('th-TH')}</span>
              <span aria-hidden="true">·</span>
              <span>ปัญหาที่ต้องแก้ {tabCounts.pendingFix.toLocaleString('th-TH')}</span>
              <span aria-hidden="true">·</span>
              <span>เรื่องร้องเรียน {tabCounts.complaint.toLocaleString('th-TH')}</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 font-medium">
                ค้างดำเนินการ {tabCounts.openCount.toLocaleString('th-TH')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 font-medium">
                แก้ไขสำเร็จ {tabCounts.resolvedCount.toLocaleString('th-TH')}
              </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {canEdit && (
              <button
                type="button"
                onClick={handleOpenCreateModal}
                className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มเคสใหม่</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleExportExcel()}
              disabled={isExportingExcel || cases.length === 0}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {isExportingExcel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
              ) : (
                <Download className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>ส่งออก Excel</span>
            </button>

            <button
              type="button"
              onClick={() => void loadCases(true)}
              disabled={isRefreshing || isLoading}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>รีเฟรชข้อมูล</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Error Recovery Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-rose-800 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="truncate">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadCases(true)}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            ลองโหลดใหม่
          </button>
        </div>
      )}

      {/* 2b. Supabase image_urls Column Helper Banner */}
      {missingImageColumnSql && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3.5 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  ฐานข้อมูล Supabase ยังไม่มีคอลัมน์เก็บรูปภาพเคส (<code className="font-mono">image_urls</code>)
                </p>
                <p className="text-amber-800 mt-0.5">
                  รูปภาพถูกอัปโหลดขึ้น Google Drive เรียบร้อยแล้ว กรุณารันคำสั่ง SQL ด้านล่างใน Supabase SQL Editor 1 ครั้ง จากนั้นกดปุ่ม <strong>"ส่งใหม่"</strong> ที่รายการเคส
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMissingImageColumnSql(false)}
              className="p-1 rounded-lg text-amber-600 hover:text-amber-900 hover:bg-amber-100 cursor-pointer shrink-0"
              aria-label="ปิดการแจ้งเตือน"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-[240px] px-3 py-2 rounded-xl bg-white border border-amber-200 font-mono text-[11px] text-slate-800 select-all overflow-x-auto">
              {ONLINE_CUSTOMER_CASES_IMAGE_COLUMN_SQL}
            </code>
            <button
              type="button"
              onClick={() => void handleCopySqlHelper()}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSql ? 'คัดลอกแล้ว' : 'คัดลอก SQL'}</span>
            </button>
            <a
              href={CUSTOMER_CASE_PHOTO_FOLDER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-2 rounded-xl border border-amber-300 bg-white hover:bg-amber-100/60 text-amber-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>เปิดโฟลเดอร์ Drive</span>
            </a>
          </div>
        </div>
      )}

      {/* 3. Main Workspace Card (Tabs + Prominent Quick-Add + Filter Toolbar + Data Table) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {/* Top Tab Switcher Bar */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Segmented Tab Control */}
          <div
            role="tablist"
            aria-label="ประเภทเคสลูกค้า"
            className="grid grid-cols-3 sm:inline-flex items-center p-1 bg-slate-100 rounded-xl w-full sm:w-auto gap-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'daily'}
              onClick={() => setActiveSubTab('daily')}
              className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                activeSubTab === 'daily'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ปัญหารายวัน ({tabCounts.daily.toLocaleString('th-TH')})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'pending_fix'}
              onClick={() => setActiveSubTab('pending_fix')}
              className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                activeSubTab === 'pending_fix'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ปัญหาที่ต้องแก้ ({tabCounts.pendingFix.toLocaleString('th-TH')})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'complaint'}
              onClick={() => setActiveSubTab('complaint')}
              className={`px-2.5 sm:px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                activeSubTab === 'complaint'
                  ? 'bg-white text-rose-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              เรื่องร้องเรียน ({tabCounts.complaint.toLocaleString('th-TH')})
            </button>
          </div>

          <div className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              แสดง <strong className="text-slate-900">{filteredCases.length.toLocaleString('th-TH')}</strong> รายการ
            </span>
            {startDate && endDate && startDate === endDate && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700 font-medium">
                  วันที่ {formatThaiWorkDate(startDate)}
                  {isTodayOnlyFilter ? ' (วันนี้)' : ''}
                </span>
              </>
            )}
            {isAllDatesFilter && (
              <>
                <span aria-hidden="true">·</span>
                <span>ทุกวัน</span>
              </>
            )}
          </div>
        </div>

        {/* Prominent Instant Quick-Add Zone (Daily Tab Only) */}
        {canEdit && activeSubTab === 'daily' && (
          <form
            onSubmit={handleQuickAddSubmit}
            className="px-4 py-4 lg:px-5 border-b space-y-3 bg-blue-50/70 border-blue-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Plus className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <h2 className="text-sm font-bold text-slate-900">
                      เพิ่มเคสด่วน (ปัญหารายวัน)
                    </h2>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span className="text-xs text-slate-600">
                      เลขที่เคสถัดไป{' '}
                      <strong className="font-mono font-bold tabular-nums px-1.5 py-0.5 rounded-md bg-white border text-blue-700 border-blue-200">
                        {nextQuickCaseNumber}
                      </strong>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    กรอกเลขคำสั่งซื้อหรือโน๊ตแล้วกด <strong className="text-slate-800">Enter</strong> เพื่อบันทึกทันที (จำวันที่และแพลตฟอร์มล่าสุดให้อัตโนมัติ)
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:items-end gap-2.5">
              {/* Date */}
              <div className="lg:w-[142px] shrink-0">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  วันที่
                </label>
                <input
                  type="date"
                  aria-label="วันที่บันทึกเคส"
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  className="w-full h-10 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-xl text-slate-900 tabular-nums focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* Platform */}
              <div className="lg:w-[126px] shrink-0">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  แพลตฟอร์ม
                </label>
                <select
                  aria-label="แพลตฟอร์ม"
                  value={quickPlatform}
                  onChange={(e) => setQuickPlatform(e.target.value as OnlineCustomerCasePlatform)}
                  className="w-full h-10 px-2.5 text-xs font-semibold bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15 cursor-pointer"
                >
                  {CASE_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              {/* Order Number */}
              <div className="lg:w-[196px] shrink-0">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  เลขคำสั่งซื้อ
                </label>
                <input
                  ref={quickOrderInputRef}
                  type="text"
                  aria-label="เลขคำสั่งซื้อ"
                  value={quickOrderNumber}
                  onChange={(e) => setQuickOrderNumber(e.target.value)}
                  placeholder="เช่น 251202ABCD1234"
                  className="w-full h-10 px-3 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* Note */}
              <div className="sm:col-span-2 lg:flex-1 min-w-0">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  โน๊ต / รายละเอียดปัญหา
                </label>
                <input
                  type="text"
                  aria-label="โน๊ต"
                  value={quickNote}
                  onChange={(e) => setQuickNote(e.target.value)}
                  placeholder="พิมพ์รายละเอียดปัญหา แล้วกด Enter เพื่อบันทึก..."
                  className="w-full h-10 px-3 text-xs bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                />
              </div>

              {/* Quick Photo Picker + Primary Submit Button */}
              <div className="sm:col-span-2 lg:w-auto flex items-center gap-2 shrink-0">
                <input
                  ref={quickFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleSelectQuickPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isQuickUploading || quickPendingPhotos.length >= MAX_CASE_PHOTOS}
                  onClick={() => quickFileInputRef.current?.click()}
                  className="h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                  title="แนบรูปภาพประกอบเคส (สูงสุด 3 รูป)"
                >
                  <ImagePlus className="w-4 h-4 text-blue-600" />
                  <span>
                    แนบรูป ({quickPendingPhotos.length}/{MAX_CASE_PHOTOS})
                  </span>
                </button>

                <button
                  type="submit"
                  disabled={isQuickUploading}
                  className="flex-1 lg:flex-none h-10 px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70 whitespace-nowrap shrink-0 shadow-xs"
                >
                  {isQuickUploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{quickUploadStatus || 'กำลังอัปโหลด...'}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>บันทึกเคส</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Quick-Add Selected Photo Previews */}
            {quickPendingPhotos.length > 0 && (
              <div className="pt-1 flex flex-wrap items-center gap-2.5">
                {quickPendingPhotos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className="relative group w-12 h-12 rounded-xl overflow-hidden border border-blue-200 bg-white shrink-0"
                  >
                    <img
                      src={photo.previewUrl}
                      alt={`รูปแนบ ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-slate-900/70 text-[9px] font-mono text-white tabular-nums">
                      {idx + 1}
                    </span>
                    {!isQuickUploading && (
                      <button
                        type="button"
                        onClick={() => handleRemoveQuickPhoto(photo.id)}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition-colors"
                        title="นำรูปนี้ออก"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                ))}
                <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                  จัดเก็บลง Drive: <span className="text-slate-800 font-semibold">{(normalizeWorkDateIso(quickDate) || todayIso).slice(0, 7)} / {nextQuickCaseNumber}</span>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Filter Toolbar (Defaults to Today's Date) */}
        <div className="px-4 py-3 border-b border-slate-200 bg-white">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
            {/* Date Range + Quick Today / All Toggle */}
            <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap sm:flex-nowrap items-end gap-1.5">
              <div className="flex-1 min-w-[118px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  ตั้งแต่วันที่
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
              <span className="text-slate-400 text-xs pb-2 shrink-0">-</span>
              <div className="flex-1 min-w-[118px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  ถึงวันที่
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl h-9 shrink-0">
                <button
                  type="button"
                  onClick={handleShowTodayOnly}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isTodayOnlyFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  วันนี้
                </button>
                <button
                  type="button"
                  onClick={handleShowAllDates}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    isAllDatesFilter
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ทั้งหมด
                </button>
              </div>
            </div>

            {/* Platform Dropdown */}
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">แพลตฟอร์ม</label>
              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value)}
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="all">ทุกแพลตฟอร์ม</option>
                {CASE_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            {/* Status Dropdown (Pending Fix & Complaint tabs) */}
            {isActionableTab && (
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  สถานะการดำเนินการ
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="all">ทุกสถานะ</option>
                  {CASE_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Search Input */}
            <div className={isActionableTab ? 'lg:col-span-2' : 'lg:col-span-4'}>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">ค้นหา</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="เลขเคส, เลขคำสั่งซื้อ, โน๊ต..."
                  className="w-full h-9 pl-8 pr-8 text-xs bg-white border border-slate-200 rounded-xl text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label="ล้างคำค้นหา"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Reset Button */}
            <div className="lg:col-span-1 flex justify-end">
              <button
                type="button"
                onClick={handleResetFilters}
                disabled={!hasActiveFilters}
                className="w-full lg:w-auto h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                title="รีเซ็ตตัวกรองกลับเป็นวันนี้"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="lg:hidden">รีเซ็ตตัวกรอง</span>
              </button>
            </div>
          </div>
        </div>

        {/* High-Density Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-3 whitespace-nowrap w-[160px]">เลขที่เคส</th>
                <th className="py-2.5 px-3 whitespace-nowrap w-[116px]">วันที่ / เวลา</th>
                <th className="py-2.5 px-3 whitespace-nowrap w-[98px]">แพลตฟอร์ม</th>
                <th className="py-2.5 px-3 whitespace-nowrap w-[184px]">เลขคำสั่งซื้อ</th>
                <th className="py-2.5 px-3 min-w-[200px]">โน๊ต</th>
                <th className="py-2.5 px-3 whitespace-nowrap w-[138px]">รูปภาพ</th>
                {isActionableTab && (
                  <th className="py-2.5 px-3 whitespace-nowrap w-[172px]">สถานะการดำเนินการ</th>
                )}
                <th className="py-2.5 px-3 text-right whitespace-nowrap w-[162px]">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {isLoading && cases.length === 0 ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-28 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="space-y-1">
                        <div className="h-3.5 w-20 bg-slate-100 rounded" />
                        <div className="h-2.5 w-12 bg-slate-100 rounded" />
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-16 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-32 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="h-3.5 w-44 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-1.5">
                        <div className="h-9 w-9 bg-slate-100 rounded-lg" />
                        <div className="h-9 w-9 bg-slate-100 rounded-lg" />
                      </div>
                    </td>
                    {isActionableTab && (
                      <td className="py-3 px-3">
                        <div className="h-7 w-32 bg-slate-100 rounded-lg" />
                      </td>
                    )}
                    <td className="py-3 px-3 text-right">
                      <div className="h-6 w-24 bg-slate-100 rounded ml-auto" />
                    </td>
                  </tr>
                ))
              ) : filteredCases.length === 0 ? (
                <tr>
                  <td
                    colSpan={isActionableTab ? 8 : 7}
                    className="py-12 px-6 text-center"
                  >
                    <p className="text-sm font-semibold text-slate-800">
                      {hasSecondaryFilters
                        ? 'ไม่พบรายการเคสที่ตรงกับเงื่อนไขการค้นหา'
                        : isTodayOnlyFilter
                        ? `ยังไม่มีบันทึก${CASE_TAB_LABELS[activeSubTab]}ของวันนี้ (${formatThaiWorkDate(todayIso)})`
                        : `ไม่พบรายการ${CASE_TAB_LABELS[activeSubTab]}ในช่วงวันที่ที่เลือก`}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      {hasSecondaryFilters
                        ? 'ลองปรับช่วงวันที่ แพลตฟอร์ม หรือคำค้นหาใหม่'
                        : activeSubTab === 'daily'
                        ? 'กรอกข้อมูลในช่องเพิ่มเคสด่วนด้านบนแล้วกด Enter ได้ทันที'
                        : 'เพิ่มเคสใหม่ได้ที่ปุ่ม "+ เพิ่มเคสใหม่" ด้านบน หรือส่งต่อมาจากแท็บปัญหารายวัน'}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {canEdit &&
                        (activeSubTab === 'daily' ? (
                          <button
                            type="button"
                            onClick={focusQuickAddInput}
                            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>เริ่มกรอกเคสใหม่</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>เพิ่มเคสในหมวดหมู่นี้</span>
                          </button>
                        ))}
                      {!isAllDatesFilter && activeTabTotalCount > 0 && (
                        <button
                          type="button"
                          onClick={handleShowAllDates}
                          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          ดูเคสทั้งหมดทุกวัน ({activeTabTotalCount.toLocaleString('th-TH')})
                        </button>
                      )}
                      {hasSecondaryFilters && (
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          ล้างตัวกรอง
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredCases.map((item) => {
                  const rowSyncState = syncStateById[item.id];
                  const isRowSyncing = rowSyncState === 'syncing';
                  const isRowFailed = rowSyncState === 'failed';
                  const isCopied = copiedId === item.id;
                  const itemImages = normalizeCustomerCaseImageUrls(item.imageUrls);
                  const recordedTimeText = formatThaiRecordedTime(item.createdAt);
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 transition-colors align-middle"
                    >
                      {/* 1. Case Number + Quiet Background Sync / Retry Indicator */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {item.caseNumber || '-'}
                          </span>
                          {isRowSyncing && (
                            <span title="กำลังบันทึกข้อมูล">
                              <Loader2 className="w-3 h-3 animate-spin text-slate-400 shrink-0" />
                            </span>
                          )}
                          {isRowFailed && (
                            <button
                              type="button"
                              onClick={() => handleRetrySync(item)}
                              className="px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-[10.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              title="ส่งข้อมูลไม่สำเร็จ คลิกเพื่อส่งใหม่"
                            >
                              ส่งใหม่
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 2. Date + Recorded Time (Clean unboxed tabular-nums) */}
                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                        <div className="font-mono text-[11.5px] font-medium text-slate-800">
                          {formatThaiWorkDate(item.caseDate)}
                        </div>
                        <div className="font-mono text-[10.5px] text-slate-400 mt-0.5 inline-flex items-center gap-1">
                          <Clock className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                          <span>{recordedTimeText}</span>
                        </div>
                      </td>

                      {/* 3. Platform (Clean unboxed typography) */}
                      <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-800">
                        {item.platform}
                      </td>

                      {/* 4. Order Number + Quick Copy */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.orderNumber ? (
                          <div className="inline-flex items-center gap-1.5 max-w-[176px]">
                            <span
                              className="font-mono text-[11.5px] text-slate-800 tabular-nums truncate"
                              title={item.orderNumber}
                            >
                              {item.orderNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(item.id, item.orderNumber)}
                              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                              title="คัดลอกเลขคำสั่งซื้อ"
                            >
                              {isCopied ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>

                      {/* 5. Note */}
                      <td className="py-2.5 px-3 text-slate-700 max-w-[340px]">
                        <div className="whitespace-pre-line break-words leading-relaxed">
                          {item.note || <span className="text-slate-400">-</span>}
                        </div>
                        {item.createdBy && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            โดย {item.createdBy}
                          </div>
                        )}
                      </td>

                      {/* 6. Attached Photo Thumbnails (up to 3, click to zoom) */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {itemImages.length > 0 ? (
                          <div className="flex items-center gap-1.5">
                            {itemImages.map((imgUrl, imgIdx) => (
                              <button
                                key={`${item.id}_img_${imgIdx}`}
                                type="button"
                                onClick={() =>
                                  setLightboxState({
                                    caseNumber: item.caseNumber,
                                    caseDate: item.caseDate,
                                    createdAt: item.createdAt,
                                    platform: item.platform,
                                    images: itemImages,
                                    index: imgIdx,
                                  })
                                }
                                className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 bg-slate-50 hover:border-blue-500 hover:scale-105 transition-all cursor-pointer shrink-0 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                                title={`ดูรูปที่ ${imgIdx + 1} ของเคส ${item.caseNumber}`}
                              >
                                <CaseDriveImage
                                  url={imgUrl}
                                  width={160}
                                  alt={`${item.caseNumber} รูปที่ ${imgIdx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>

                      {/* 7. Action Status (Pending Fix & Complaint tabs — Inline Dropdown) */}
                      {isActionableTab && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {canEdit ? (
                            <div className="relative inline-flex items-center w-full max-w-[164px]">
                              <select
                                value={item.status || 'กำลังแก้ไข'}
                                onChange={(e) =>
                                  handleInlineStatusChange(
                                    item,
                                    e.target.value as OnlineCustomerCaseStatus
                                  )
                                }
                                aria-label={`สถานะเคส ${item.caseNumber}`}
                                className={`w-full h-8 px-2.5 pr-6 text-xs font-semibold rounded-lg border transition-colors cursor-pointer focus:outline-none ${getStatusSelectClass(
                                  item.status
                                )}`}
                              >
                                {CASE_STATUSES.map((st) => (
                                  <option key={st} value={st} className="bg-white text-slate-900">
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <span
                              className={`text-xs font-semibold ${getStatusTextClass(item.status)}`}
                            >
                              {item.status || 'กำลังแก้ไข'}
                            </span>
                          )}
                        </td>
                      )}

                      {/* Actions */}
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {canEdit || canDelete ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleOpenMoveModal(item)}
                                className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                title="ส่งต่อ / ย้ายเคสไปยังแท็บอื่น (คงเลขที่เคสเดิม)"
                              >
                                <ArrowRightCircle className="w-3.5 h-3.5" />
                                <span>ส่งต่อเคส</span>
                              </button>
                            )}

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(item)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                title="แก้ไขเคส / แนบรูปภาพ"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeletingCase(item)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                title="ลบเคส"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">ดูอย่างเดียว</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. Add / Edit Case Modal */}
      {isFormModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 leading-snug break-words">
                  {editingCase ? 'แก้ไขบันทึกเคสลูกค้า' : 'เพิ่มบันทึกเคสลูกค้าใหม่'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums flex flex-wrap items-center gap-x-2">
                  <span>
                    เลขที่เคส: <strong className="text-slate-800">{previewCaseNumber}</strong>
                  </span>
                  {editingCase && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>บันทึกเมื่อ {formatThaiRecordedTime(editingCase.createdAt)}</span>
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={isFormUploading}
                onClick={handleCloseFormModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-40 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
              {/* Tab Category Toggle inside Form */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  หมวดหมู่แท็บ
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                  {ALL_CASE_TABS.map((tabKey) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setFormTabType(tabKey)}
                      className={`py-2 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        formTabType === tabKey
                          ? tabKey === 'complaint'
                            ? 'bg-white text-rose-700 shadow-2xs'
                            : 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {CASE_TAB_LABELS[tabKey]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 1: Case Number (Read-only) + Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เลขที่เคส (รันอัตโนมัติ)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={previewCaseNumber}
                    className="w-full h-9 px-3 text-xs font-mono font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-700 tabular-nums focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    วันที่ <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 tabular-nums focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Row 2: Platform + Order Number */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    แพลตฟอร์ม <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formPlatform}
                    onChange={(e) => setFormPlatform(e.target.value as OnlineCustomerCasePlatform)}
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {CASE_PLATFORMS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เลขคำสั่งซื้อ
                  </label>
                  <input
                    type="text"
                    value={formOrderNumber}
                    onChange={(e) => setFormOrderNumber(e.target.value)}
                    placeholder="เช่น 251202ABCD1234"
                    className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Row 3: Status Dropdown (Pending Fix & Complaint tabs) */}
              {hasCaseStatusColumn(formTabType) && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    สถานะการดำเนินการ <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as OnlineCustomerCaseStatus)}
                    className="w-full h-9 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {CASE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Row 4: Note */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">โน๊ต</label>
                <textarea
                  rows={3}
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="ระบุรายละเอียดปัญหา หรือแนวทางติดตามแก้ไข..."
                  className="w-full p-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 resize-y"
                />
              </div>

              {/* Row 5: Photo Attachments (Max 3, Google Drive 2-level folders) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-slate-700 tabular-nums">
                    รูปภาพแนบ ({formExistingImageUrls.length + formPendingPhotos.length}/{MAX_CASE_PHOTOS})
                  </label>
                  <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
                    Drive: {(normalizeWorkDateIso(formDate) || todayIso).slice(0, 7)} / {previewCaseNumber}
                  </span>
                </div>

                <input
                  ref={formFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleSelectFormPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />

                <div className="grid grid-cols-3 gap-2.5">
                  {/* Existing Drive images */}
                  {formExistingImageUrls.map((imgUrl, idx) => (
                    <div
                      key={`existing_${idx}_${imgUrl}`}
                      className="relative aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 bg-slate-50 group"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxState({
                            caseNumber: previewCaseNumber,
                            caseDate: formDate,
                            createdAt: editingCase?.createdAt,
                            platform: formPlatform,
                            images: [
                              ...formExistingImageUrls,
                              ...formPendingPhotos.map((p) => p.previewUrl),
                            ],
                            index: idx,
                          })
                        }
                        className="w-full h-full block cursor-pointer"
                        title="คลิกเพื่อขยายดูรูป"
                      >
                        <CaseDriveImage
                          url={imgUrl}
                          width={400}
                          alt={`${previewCaseNumber} รูปที่ ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-slate-900/70 text-[10px] font-mono text-white tabular-nums">
                        รูปที่ {idx + 1}
                      </span>
                      {!isFormUploading && (
                        <button
                          type="button"
                          onClick={() => handleRemoveFormExistingPhoto(imgUrl)}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition-colors"
                          title="นำออกจากรายการเคส (คงไฟล์เดิมไว้ใน Google Drive)"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}

                  {/* Newly selected pending local images */}
                  {formPendingPhotos.map((photo, idx) => {
                    const slotIdx = formExistingImageUrls.length + idx;
                    return (
                      <div
                        key={photo.id}
                        className="relative aspect-[4/3] rounded-xl overflow-hidden border border-blue-300 bg-blue-50/40 group"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxState({
                              caseNumber: previewCaseNumber,
                              caseDate: formDate,
                              createdAt: editingCase?.createdAt,
                              platform: formPlatform,
                              images: [
                                ...formExistingImageUrls,
                                ...formPendingPhotos.map((p) => p.previewUrl),
                              ],
                              index: slotIdx,
                            })
                          }
                          className="w-full h-full block cursor-pointer"
                          title="คลิกเพื่อดูตัวอย่างรูป"
                        >
                          <img
                            src={photo.previewUrl}
                            alt={`รูปใหม่ ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-blue-600/90 text-[10px] font-semibold text-white">
                          รูปใหม่
                        </span>
                        {!isFormUploading && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFormPendingPhoto(photo.id)}
                            className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer transition-colors"
                            title="นำรูปนี้ออก"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {/* Empty Add Photo Slots */}
                  {Array.from({
                    length: Math.max(
                      0,
                      MAX_CASE_PHOTOS - (formExistingImageUrls.length + formPendingPhotos.length)
                    ),
                  }).map((_, emptyIdx) => (
                    <button
                      key={`empty_slot_${emptyIdx}`}
                      type="button"
                      disabled={isFormUploading}
                      onClick={() => formFileInputRef.current?.click()}
                      className="aspect-[4/3] rounded-xl border border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/40 text-slate-500 hover:text-blue-700 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span className="text-[11px] font-semibold">เพิ่มรูป</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 mt-1.5">
                  อัปโหลดสูงสุด 3 รูป · กรณีนำรูปเดิมออกจากเคส ไฟล์ต้นฉบับจะยังคงเก็บไว้ใน Google Drive
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isFormUploading}
                  onClick={handleCloseFormModal}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-40"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={isFormUploading}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                >
                  {isFormUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{formUploadStatus || 'กำลังอัปโหลดรูป...'}</span>
                    </>
                  ) : (
                    <span>{editingCase ? 'บันทึกการแก้ไข' : 'บันทึกเคสใหม่'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 5. Move / Forward Case Between Tabs Modal */}
      {movingCase && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-fit min-w-[min(100%,320px)] max-w-[min(100%,460px)] max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 leading-snug break-words">
                  ส่งต่อ / ย้ายหมวดหมู่เคส
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5 break-words">
                  จากแท็บ <strong className="text-slate-700">{CASE_TAB_LABELS[movingCase.tabType]}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMovingCase(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
              <div className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="font-mono font-bold text-slate-900 tabular-nums">
                  {movingCase.caseNumber} · {formatThaiWorkDate(movingCase.caseDate)} · {movingCase.platform}
                </div>
                {movingCase.orderNumber && (
                  <div className="font-mono text-slate-700">
                    เลขคำสั่งซื้อ: {movingCase.orderNumber}
                  </div>
                )}
                {movingCase.note && (
                  <div className="text-slate-600 line-clamp-2">{movingCase.note}</div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  เลือกแท็บปลายทางที่ต้องการส่งต่อ
                </label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                  {ALL_CASE_TABS.filter((t) => t !== movingCase.tabType).map((tabKey) => (
                    <button
                      key={tabKey}
                      type="button"
                      onClick={() => setMoveTargetTab(tabKey)}
                      className={`py-2 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        moveTargetTab === tabKey
                          ? tabKey === 'complaint'
                            ? 'bg-white text-rose-700 shadow-2xs'
                            : 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {CASE_TAB_LABELS[tabKey]}
                    </button>
                  ))}
                </div>
              </div>

              {hasCaseStatusColumn(moveTargetTab) && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เลือกสถานะการดำเนินการเริ่มต้น
                  </label>
                  <select
                    value={moveTargetStatus}
                    onChange={(e) =>
                      setMoveTargetStatus(e.target.value as OnlineCustomerCaseStatus)
                    }
                    className="w-full h-9 px-3 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {CASE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  โน๊ตเพิ่มเติม (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={moveExtraNote}
                  onChange={(e) => setMoveExtraNote(e.target.value)}
                  placeholder="เพิ่มรายละเอียดการส่งต่อ..."
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMovingCase(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmMoveCase}
                  className={`px-4 py-2 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    moveTargetTab === 'complaint'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  <span>ยืนยันส่งต่อไป "{CASE_TAB_LABELS[moveTargetTab]}"</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 6. Delete Confirmation Modal */}
      {deletingCase && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-fit min-w-[min(100%,300px)] max-w-[min(100%,420px)] max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 leading-snug break-words">
                ยืนยันการลบเคสลูกค้า
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed break-words">
                ต้องการลบเคส{' '}
                <strong className="font-mono text-slate-900">{deletingCase.caseNumber}</strong>{' '}
                ({deletingCase.platform} · {formatThaiWorkDate(deletingCase.caseDate)}) ออกจากระบบใช่หรือไม่?
                {normalizeCustomerCaseImageUrls(deletingCase.imageUrls).length > 0 && (
                  <span className="block text-[11px] text-slate-400 mt-1">
                    หมายเหตุ: ไฟล์รูปภาพที่อัปโหลดไว้ใน Google Drive จะไม่ถูกลบ
                  </span>
                )}
              </p>
              <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingCase(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span>ลบเคสนี้</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. Fullscreen Image Lightbox Viewer */}
      {lightboxState && lightboxState.images.length > 0 && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/90 flex flex-col p-3 sm:p-5"
          onClick={() => setLightboxState(null)}
        >
          {/* Lightbox Header */}
          <div
            className="flex items-center justify-between gap-3 text-white pb-3 max-w-5xl w-full mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <div className="font-mono text-xs sm:text-sm font-bold tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{lightboxState.caseNumber}</span>
                {lightboxState.platform && (
                  <>
                    <span className="text-slate-500">·</span>
                    <span className="font-sans font-semibold text-slate-200">{lightboxState.platform}</span>
                  </>
                )}
                <span className="text-slate-500">·</span>
                <span className="text-slate-300 font-normal">
                  {formatThaiWorkDate(lightboxState.caseDate)}
                  {lightboxState.createdAt ? ` · ${formatThaiRecordedTime(lightboxState.createdAt)}` : ''}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                รูปที่ {lightboxState.index + 1} / {lightboxState.images.length}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!lightboxState.images[lightboxState.index]?.startsWith('blob:') && (
                <a
                  href={getDriveOpenUrl(lightboxState.images[lightboxState.index])}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">เปิดใน Google Drive</span>
                  <span className="sm:hidden">Drive</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setLightboxState(null)}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                aria-label="ปิดหน้าต่างดูรูป"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Main Image Stage */}
          <div
            className="flex-1 min-h-0 relative flex items-center justify-center max-w-5xl w-full mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxState.images.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxState((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index - 1 + prev.images.length) % prev.images.length,
                        }
                      : prev
                  )
                }
                className="absolute left-1 sm:left-3 z-10 w-10 h-10 rounded-full bg-slate-900/75 hover:bg-slate-800 border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="รูปก่อนหน้า"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <div className="max-h-full max-w-full flex items-center justify-center p-2">
              <CaseDriveImage
                url={lightboxState.images[lightboxState.index]}
                width={1600}
                alt={`${lightboxState.caseNumber} รูปที่ ${lightboxState.index + 1}`}
                className="max-h-[75vh] max-w-full object-contain rounded-xl shadow-2xl bg-slate-900"
              />
            </div>

            {lightboxState.images.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxState((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index + 1) % prev.images.length,
                        }
                      : prev
                  )
                }
                className="absolute right-1 sm:right-3 z-10 w-10 h-10 rounded-full bg-slate-900/75 hover:bg-slate-800 border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="รูปถัดไป"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Bottom Thumbnail Strip */}
          {lightboxState.images.length > 1 && (
            <div
              className="pt-3 flex items-center justify-center gap-2 max-w-5xl w-full mx-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {lightboxState.images.map((imgUrl, idx) => (
                <button
                  key={`lb_thumb_${idx}`}
                  type="button"
                  onClick={() =>
                    setLightboxState((prev) => (prev ? { ...prev, index: idx } : prev))
                  }
                  className={`w-14 h-14 rounded-xl overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                    idx === lightboxState.index
                      ? 'border-blue-400 scale-105'
                      : 'border-white/20 opacity-60 hover:opacity-100'
                  }`}
                >
                  <CaseDriveImage
                    url={imgUrl}
                    width={160}
                    alt={`ตัวอย่างรูปที่ ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
