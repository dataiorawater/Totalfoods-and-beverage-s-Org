import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FleetVehicle,
  HiredTransferSlip,
  HiredTransferSlipCategory,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  deleteStorePhotoFromDrive,
  uploadHiredTransferSlipToDrive,
} from '../services/googleDrive';
import {
  appendHiredTransferSlipsToSheet,
  deleteHiredTransferSlipFromSheet,
  fetchHiredTransferSlipsFromSheet,
  normalizeHiredTransferSlipCategory,
  resolveDomainSpreadsheetId,
  updateHiredTransferSlipInSheet,
} from '../services/googleSheets';
import {
  formatThaiWorkDate,
  normalizeWorkDateIso,
  printHiredTransferSlips4Up,
  resolveSlipImageSrc,
} from '../services/hiredTransferSlipPrint';
import { hasPermission } from '../services/permissions';
import { publishNotificationToSupabase } from '../services/notificationService';
import { buildTransferSlipNotificationPayload } from '../utils/realtimeNotifications';
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit2,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';

interface HiredTransferSlipsViewProps {
  currentUser: StaffUser;
  roleList?: RoleDefinition[];
  fleetVehicles?: FleetVehicle[];
  sheetsConfig?: SheetsConfig;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

interface FailedUploadItem {
  id: string;
  file: File;
  fileName: string;
  workDate: string;
  category: HiredTransferSlipCategory;
  driverName: string;
  note: string;
  error: string;
}

const LOCAL_SLIPS_CACHE_KEY = 'iora_hired_transfer_slips_cache_v1';

const TRANSFER_SLIP_CATEGORIES: ReadonlyArray<{
  id: HiredTransferSlipCategory;
  label: string;
}> = [
  { id: 'cash_online', label: 'รถเงินสดออนไลน์' },
  { id: 'cash_sales', label: 'รถเงินสดงานเซลล์' },
  { id: 'paper_fee', label: 'ค่ากระดาษ' },
  { id: 'other', label: 'อื่นๆ' },
];

function getTransferSlipCategoryLabel(category?: HiredTransferSlipCategory): string {
  const normalized = normalizeHiredTransferSlipCategory(category);
  return (
    TRANSFER_SLIP_CATEGORIES.find((c) => c.id === normalized)?.label ||
    'รถเงินสดออนไลน์'
  );
}

function getTodayBangkokIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const pick = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const y = pick('year');
    const m = pick('month').padStart(2, '0');
    const d = pick('day').padStart(2, '0');
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return new Date().toISOString().slice(0, 10);
}

function loadCachedSlips(): HiredTransferSlip[] {
  try {
    const raw = localStorage.getItem(LOCAL_SLIPS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s: any) => s && typeof s.id === 'string')
      .map((s: any) => ({
        ...s,
        workDate: normalizeWorkDateIso(s.workDate),
        category: normalizeHiredTransferSlipCategory(s.category),
      }));
  } catch {
    return [];
  }
}

function saveCachedSlips(slips: HiredTransferSlip[]): void {
  try {
    // Strip heavy in-memory dataUrls before writing localStorage cache
    const slim = slips.slice(0, 500).map(({ localPreviewUrl: _omit, ...rest }) => rest);
    localStorage.setItem(LOCAL_SLIPS_CACHE_KEY, JSON.stringify(slim));
  } catch {
    // ignore storage quota failures
  }
}

function createSlipId(): string {
  return `slip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const HiredTransferSlipsView: React.FC<HiredTransferSlipsViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles = [],
  sheetsConfig,
  onShowToast,
}) => {
  const canEdit = hasPermission(currentUser, 'hired_transfer_slips:edit', roleList);
  const canDelete = hasPermission(currentUser, 'hired_transfer_slips:delete', roleList);

  const dbSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'logistics'),
    [sheetsConfig]
  );

  // Slips state (persisted in Google Sheets + Google Drive)
  const [slips, setSlips] = useState<HiredTransferSlip[]>(() => loadCachedSlips());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});

  // Upload form state
  const [uploadCategory, setUploadCategory] = useState<HiredTransferSlipCategory>('cash_online');
  const [uploadWorkDate, setUploadWorkDate] = useState<string>(() => getTodayBangkokIso());
  const [uploadDriverName, setUploadDriverName] = useState<string>('');
  const [uploadNote, setUploadNote] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<{
    active: boolean;
    completed: number;
    total: number;
    currentFileName: string;
  } | null>(null);
  const [failedUploads, setFailedUploads] = useState<FailedUploadItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Filter & separated storage tab state
  const [activeCategoryTab, setActiveCategoryTab] =
    useState<HiredTransferSlipCategory>('cash_online');
  const [filterWorkDate, setFilterWorkDate] = useState<string>(() => getTodayBangkokIso());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSlipIds, setSelectedSlipIds] = useState<Set<string>>(new Set());

  // Modals
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [lightboxSlipId, setLightboxSlipId] = useState<string | null>(null);
  const [editingSlip, setEditingSlip] = useState<HiredTransferSlip | null>(null);
  const [editCategory, setEditCategory] = useState<HiredTransferSlipCategory>('cash_online');
  const [editWorkDate, setEditWorkDate] = useState<string>('');
  const [editDriverName, setEditDriverName] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [deletingSlip, setDeletingSlip] = useState<HiredTransferSlip | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Driver suggestions from Fleet Management
  const driverSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const v of fleetVehicles) {
      const name = String(v.driverName || '').trim();
      if (name) names.add(name);
    }
    for (const s of slips) {
      const name = String(s.driverName || '').trim();
      if (name) names.add(name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'th'));
  }, [fleetVehicles, slips]);

  // Fetch slips from Google Sheets
  const loadSlips = useCallback(
    async (forceRefresh = false) => {
      if (!dbSpreadsheetId) {
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }
      if (forceRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const fetched = await fetchHiredTransferSlipsFromSheet(dbSpreadsheetId);
        // Preserve ephemeral localPreviewUrl for slips uploaded during this session
        setSlips((prev) => {
          const previewMap = new Map<string, string>();
          for (const p of prev) {
            if (p.localPreviewUrl) previewMap.set(p.id, p.localPreviewUrl);
          }
          const merged = fetched.map((s) => ({
            ...s,
            localPreviewUrl: previewMap.get(s.id),
          }));
          saveCachedSlips(merged);
          return merged;
        });

        // If default filter date has no slips yet on initial load, jump to most recent date with slips
        if (!forceRefresh && fetched.length > 0) {
          setFilterWorkDate((curr) => {
            if (!curr) return curr;
            const hasOnCurr = fetched.some((s) => s.workDate === curr);
            return hasOnCurr ? curr : fetched[0].workDate || curr;
          });
        }
        if (forceRefresh) {
          onShowToast?.(`รีเฟรชรายการสลิปโอนรถเงินสดแล้ว (${fetched.length.toLocaleString()} รูป)`, 'success');
        }
      } catch (err: any) {
        const msg = err?.message || 'ไม่สามารถโหลดรายการสลิปโอนรถเงินสดจาก Google Sheets ได้';
        setLoadError(msg);
        if (forceRefresh) onShowToast?.(msg, 'error');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [dbSpreadsheetId, onShowToast]
  );

  useEffect(() => {
    void loadSlips(false);
  }, [loadSlips]);

  // Category tab totals (all dates + currently filtered work date)
  const categoryStats = useMemo(() => {
    const totalByCat: Record<HiredTransferSlipCategory, number> = {
      cash_online: 0,
      cash_sales: 0,
      paper_fee: 0,
      other: 0,
    };
    const dateByCat: Record<HiredTransferSlipCategory, number> = {
      cash_online: 0,
      cash_sales: 0,
      paper_fee: 0,
      other: 0,
    };
    for (const s of slips) {
      const cat = normalizeHiredTransferSlipCategory(s.category);
      totalByCat[cat] += 1;
      if (!filterWorkDate || s.workDate === filterWorkDate) {
        dateByCat[cat] += 1;
      }
    }
    return { totalByCat, dateByCat };
  }, [slips, filterWorkDate]);

  // Slips strictly inside the active storage tab
  const slipsInActiveTab = useMemo(() => {
    return slips.filter(
      (s) => normalizeHiredTransferSlipCategory(s.category) === activeCategoryTab
    );
  }, [slips, activeCategoryTab]);

  // Available dates with slip counts within the active storage tab (sorted newest first)
  const dateSummaries = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of slipsInActiveTab) {
      if (!s.workDate) continue;
      map.set(s.workDate, (map.get(s.workDate) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [slipsInActiveTab]);

  // Filtered slips according to active storage tab, selected work date, and search query
  const filteredSlips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slipsInActiveTab.filter((s) => {
      if (filterWorkDate && s.workDate !== filterWorkDate) return false;
      if (q) {
        const catLabel = getTransferSlipCategoryLabel(s.category);
        const hay = `${catLabel} ${s.driverName} ${s.note} ${s.workDate} ${formatThaiWorkDate(s.workDate)} ${s.uploadedBy}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [slipsInActiveTab, filterWorkDate, searchQuery]);

  const activeCategoryLabel = getTransferSlipCategoryLabel(activeCategoryTab);

  // Keep selectedSlipIds pruned to currently filtered slips
  useEffect(() => {
    setSelectedSlipIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(filteredSlips.map((s) => s.id));
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [filteredSlips]);

  // Slips to print: selected subset if any selected, otherwise all filtered slips
  const slipsToPrint = useMemo(() => {
    if (selectedSlipIds.size === 0) return filteredSlips;
    return filteredSlips.filter((s) => selectedSlipIds.has(s.id));
  }, [filteredSlips, selectedSlipIds]);

  const printPages = useMemo(() => {
    const pages: HiredTransferSlip[][] = [];
    for (let i = 0; i < slipsToPrint.length; i += 4) {
      pages.push(slipsToPrint.slice(i, i + 4));
    }
    return pages;
  }, [slipsToPrint]);

  const activeWorkDateLabel = filterWorkDate
    ? formatThaiWorkDate(filterWorkDate)
    : 'ทุกวันที่วิ่งงาน';

  // Core batch upload pipeline (unlimited files, concurrency 2)
  const processFilesUpload = useCallback(
    async (
      files: File[],
      meta: {
        workDate: string;
        category: HiredTransferSlipCategory;
        driverName: string;
        note: string;
      }
    ) => {
      if (!canEdit) return;
      const imageFiles = files.filter(
        (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name)
      );
      if (imageFiles.length === 0) {
        onShowToast?.('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP)', 'info');
        return;
      }
      if (!meta.workDate) {
        onShowToast?.('กรุณาเลือกวันที่วิ่งงานก่อนอัพโหลดรูปสลิป', 'error');
        return;
      }

      const targetCategory = normalizeHiredTransferSlipCategory(meta.category);
      const targetCategoryLabel = getTransferSlipCategoryLabel(targetCategory);

      setUploadProgress({
        active: true,
        completed: 0,
        total: imageFiles.length,
        currentFileName: imageFiles[0].name,
      });

      const uploadedSlips: HiredTransferSlip[] = [];
      const newlyFailed: FailedUploadItem[] = [];
      let completedCount = 0;
      let cursor = 0;
      const CONCURRENCY = 2;

      const worker = async () => {
        while (cursor < imageFiles.length) {
          const idx = cursor++;
          const file = imageFiles[idx];
          setUploadProgress({
            active: true,
            completed: completedCount,
            total: imageFiles.length,
            currentFileName: file.name,
          });
          try {
            const driveRes = await uploadHiredTransferSlipToDrive(file, {
              workDate: meta.workDate,
              driverName: meta.driverName.trim() || targetCategoryLabel,
              sequenceNumber: idx + 1,
            });
            uploadedSlips.push({
              id: createSlipId(),
              workDate: meta.workDate,
              category: targetCategory,
              driverName: meta.driverName.trim(),
              note: meta.note.trim(),
              fileId: driveRes.fileId,
              imageUrl: driveRes.thumbnailUrl,
              webViewLink: driveRes.webViewLink,
              uploadedAt: new Date().toISOString(),
              uploadedBy: currentUser.name || 'เจ้าหน้าที่',
              localPreviewUrl: driveRes.localDataUrl,
            });
          } catch (err: any) {
            newlyFailed.push({
              id: `fail_${Date.now()}_${idx}`,
              file,
              fileName: file.name,
              workDate: meta.workDate,
              category: targetCategory,
              driverName: meta.driverName.trim(),
              note: meta.note.trim(),
              error: err?.message || 'อัพโหลดไม่สำเร็จ',
            });
          } finally {
            completedCount += 1;
            setUploadProgress({
              active: true,
              completed: completedCount,
              total: imageFiles.length,
              currentFileName: file.name,
            });
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, imageFiles.length) }, () => worker())
      );

      if (uploadedSlips.length > 0) {
        if (dbSpreadsheetId) {
          try {
            await appendHiredTransferSlipsToSheet(dbSpreadsheetId, uploadedSlips);
          } catch (sheetErr: any) {
            onShowToast?.(
              `อัพโหลดรูปขึ้น Drive แล้ว แต่บันทึกลง Google Sheets ไม่สำเร็จ: ${sheetErr?.message || sheetErr}`,
              'error'
            );
          }
        }

        setSlips((prev) => {
          const next = [...uploadedSlips, ...prev].sort((a, b) => {
            const dCmp = b.workDate.localeCompare(a.workDate);
            if (dCmp !== 0) return dCmp;
            return b.uploadedAt.localeCompare(a.uploadedAt);
          });
          saveCachedSlips(next);
          return next;
        });

        // Switch storage tab & filter date to match the newly uploaded slips immediately
        setActiveCategoryTab(targetCategory);
        setFilterWorkDate(meta.workDate);
        setSelectedSlipIds(new Set());

        void publishNotificationToSupabase(
          buildTransferSlipNotificationPayload({
            count: uploadedSlips.length,
            categoryLabel: targetCategoryLabel,
            workDate: formatThaiWorkDate(meta.workDate),
            driverName: meta.driverName.trim() || undefined,
            actor: currentUser,
          })
        );
      }

      if (newlyFailed.length > 0) {
        setFailedUploads((prev) => [...prev, ...newlyFailed]);
      }

      setUploadProgress(null);

      if (uploadedSlips.length > 0 && newlyFailed.length === 0) {
        onShowToast?.(
          `อัพโหลดเข้าแทป "${targetCategoryLabel}" สำเร็จ ${uploadedSlips.length.toLocaleString()} รูป (${formatThaiWorkDate(
            meta.workDate
          )})`,
          'success'
        );
      } else if (uploadedSlips.length > 0 && newlyFailed.length > 0) {
        onShowToast?.(
          `อัพโหลดสำเร็จ ${uploadedSlips.length} รูป · ล้มเหลว ${newlyFailed.length} รูป (สามารถกดลองใหม่ได้)`,
          'info'
        );
      } else if (newlyFailed.length > 0) {
        onShowToast?.(`อัพโหลดไม่สำเร็จ ${newlyFailed.length} รูป กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่`, 'error');
      }
    },
    [canEdit, currentUser.name, dbSpreadsheetId, onShowToast]
  );

  // Support Ctrl+V / Cmd+V paste of slip images directly on the page
  useEffect(() => {
    if (!canEdit) return;
    const handlePaste = (e: ClipboardEvent) => {
      // Ignore paste when user is typing inside an input/textarea or modal is open
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (editingSlip || deletingSlip || isPrintPreviewOpen || lightboxSlipId) return;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        const items = Array.from(e.clipboardData?.items || []);
        const hasImage = items.some((it) => it.type.startsWith('image/'));
        if (!hasImage) return;
      }
      const files: File[] = [];
      const items = Array.from(e.clipboardData?.items || []);
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0 && !uploadProgress?.active) {
        e.preventDefault();
        void processFilesUpload(files, {
          workDate: uploadWorkDate,
          category: uploadCategory,
          driverName: uploadDriverName,
          note: uploadNote,
        });
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [
    canEdit,
    editingSlip,
    deletingSlip,
    isPrintPreviewOpen,
    lightboxSlipId,
    uploadProgress?.active,
    uploadWorkDate,
    uploadCategory,
    uploadDriverName,
    uploadNote,
    processFilesUpload,
  ]);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length > 0) {
      void processFilesUpload(fileList, {
        workDate: uploadWorkDate,
        category: uploadCategory,
        driverName: uploadDriverName,
        note: uploadNote,
      });
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (!canEdit || uploadProgress?.active) return;
    const dropped = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (dropped.length > 0) {
      void processFilesUpload(dropped, {
        workDate: uploadWorkDate,
        category: uploadCategory,
        driverName: uploadDriverName,
        note: uploadNote,
      });
    }
  };

  const handleRetryFailedUpload = async (item: FailedUploadItem) => {
    setFailedUploads((prev) => prev.filter((f) => f.id !== item.id));
    await processFilesUpload([item.file], {
      workDate: item.workDate,
      category: item.category,
      driverName: item.driverName,
      note: item.note,
    });
  };

  const handleToggleSelectSlip = (id: string) => {
    setSelectedSlipIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStartEdit = (slip: HiredTransferSlip) => {
    setEditingSlip(slip);
    setEditCategory(normalizeHiredTransferSlipCategory(slip.category));
    setEditWorkDate(normalizeWorkDateIso(slip.workDate));
    setEditDriverName(slip.driverName);
    setEditNote(slip.note);
  };

  const handleSaveEdit = async () => {
    if (!editingSlip || !editWorkDate || isSavingEdit) return;
    setIsSavingEdit(true);
    const updated: HiredTransferSlip = {
      ...editingSlip,
      category: editCategory,
      workDate: normalizeWorkDateIso(editWorkDate),
      driverName: editDriverName.trim(),
      note: editNote.trim(),
    };
    try {
      if (dbSpreadsheetId) {
        await updateHiredTransferSlipInSheet(dbSpreadsheetId, updated);
      }
      setSlips((prev) => {
        const next = prev
          .map((s) => (s.id === updated.id ? updated : s))
          .sort((a, b) => {
            const dCmp = b.workDate.localeCompare(a.workDate);
            if (dCmp !== 0) return dCmp;
            return b.uploadedAt.localeCompare(a.uploadedAt);
          });
        saveCachedSlips(next);
        return next;
      });
      onShowToast?.('บันทึกการแก้ไขข้อมูลสลิปเรียบร้อยแล้ว', 'success');
      setEditingSlip(null);
    } catch (err: any) {
      onShowToast?.(err?.message || 'ไม่สามารถบันทึกการแก้ไขได้', 'error');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canDelete || !deletingSlip || isDeleting) return;
    setIsDeleting(true);
    try {
      if (dbSpreadsheetId) {
        await deleteHiredTransferSlipFromSheet(dbSpreadsheetId, deletingSlip.id);
      }
      if (deletingSlip.fileId) {
        try {
          await deleteStorePhotoFromDrive(deletingSlip.fileId);
        } catch {
          // Non-fatal if file was already deleted in Drive
        }
      }
      setSlips((prev) => {
        const next = prev.filter((s) => s.id !== deletingSlip.id);
        saveCachedSlips(next);
        return next;
      });
      setSelectedSlipIds((prev) => {
        const next = new Set(prev);
        next.delete(deletingSlip.id);
        return next;
      });
      onShowToast?.('ลบสลิปเรียบร้อยแล้ว', 'success');
      setDeletingSlip(null);
    } catch (err: any) {
      onShowToast?.(err?.message || 'ไม่สามารถลบสลิปได้', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  const handlePrintNow = async () => {
    if (slipsToPrint.length === 0 || isPrinting) return;
    setIsPrinting(true);
    try {
      await printHiredTransferSlips4Up({
        slips: slipsToPrint,
        workDateLabel: activeWorkDateLabel,
        categoryLabel: activeCategoryLabel,
        preparedBy: currentUser.name || 'เจ้าหน้าที่',
      });
    } catch (err: any) {
      onShowToast?.(err?.message || 'ไม่สามารถเปิดหน้าต่างพิมพ์สลิปได้', 'error');
    } finally {
      setIsPrinting(false);
    }
  };

  // Lightbox navigation
  const lightboxIndex = useMemo(
    () => (lightboxSlipId ? filteredSlips.findIndex((s) => s.id === lightboxSlipId) : -1),
    [filteredSlips, lightboxSlipId]
  );
  const lightboxSlip = lightboxIndex >= 0 ? filteredSlips[lightboxIndex] : null;

  return (
    <div className="space-y-4 pb-20">
      {/* 1. Header Bar (Single-Elevation Card) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg lg:text-xl font-bold text-slate-900 tracking-tight truncate">
                สลิปโอนรถเงินสด
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                ทั้งหมด {slips.length.toLocaleString('th-TH')} สลิป · {dateSummaries.length} วันวิ่งงาน
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setIsPrintPreviewOpen(true)}
              disabled={slipsToPrint.length === 0}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>
                {selectedSlipIds.size > 0
                  ? `พิมพ์ที่เลือก (${slipsToPrint.length} รูป · ${printPages.length} หน้า A4)`
                  : `พิมพ์สลิปทั้งหมด (${slipsToPrint.length} รูป · ${Math.max(0, printPages.length)} หน้า A4)`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void loadSlips(true)}
              disabled={isRefreshing || isLoading}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>รีเฟรชข้อมูล</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Upload Card (Category Dropdown + Multi-file Batch Upload + Optional Metadata) */}
      {canEdit && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 lg:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="select-upload-slip-category"
                className="block text-[11px] font-semibold text-slate-600 mb-1"
              >
                แทปจัดเก็บ / หมวดหมู่ <span className="text-rose-600">*</span>
              </label>
              <select
                id="select-upload-slip-category"
                value={uploadCategory}
                onChange={(e) =>
                  setUploadCategory(e.target.value as HiredTransferSlipCategory)
                }
                className="w-full h-9 px-3 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {TRANSFER_SLIP_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                วันที่วิ่งงาน / วันที่โอน <span className="text-rose-600">*</span>
              </label>
              <input
                type="date"
                value={uploadWorkDate}
                onChange={(e) => setUploadWorkDate(e.target.value)}
                className="w-full h-9 px-3 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                ชื่อผู้รับงาน / ผู้รับเงิน (ไม่บังคับ)
              </label>
              <input
                type="text"
                list="hired-slip-driver-suggestions"
                value={uploadDriverName}
                onChange={(e) => setUploadDriverName(e.target.value)}
                placeholder="เลือกหรือพิมพ์ชื่อผู้รับงาน..."
                className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              <datalist id="hired-slip-driver-suggestions">
                {driverSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                หมายเหตุ (ไม่บังคับ)
              </label>
              <input
                type="text"
                value={uploadNote}
                onChange={(e) => setUploadNote(e.target.value)}
                placeholder="เช่น รอบเช้า, โอนครบยอด..."
                className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          {/* Drag & Drop / Multi-File Picker Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!uploadProgress?.active) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => {
              if (!uploadProgress?.active) fileInputRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploadProgress?.active) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors cursor-pointer ${
              uploadProgress?.active
                ? 'border-blue-300 bg-blue-50/40 cursor-wait'
                : isDragging
                ? 'border-blue-500 bg-blue-50/70'
                : 'border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileInputChange}
              className="hidden"
            />

            {uploadProgress?.active ? (
              <div className="space-y-2 max-w-md mx-auto">
                <div className="flex items-center justify-center gap-2 text-blue-700 text-xs font-bold">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="tabular-nums">
                    กำลังอัพโหลด {uploadProgress.completed} / {uploadProgress.total} รูป...
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-200"
                    style={{
                      width: `${Math.max(
                        8,
                        Math.round((uploadProgress.completed / Math.max(1, uploadProgress.total)) * 100)
                      )}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 truncate">
                  {uploadProgress.currentFileName}
                </p>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-blue-600 shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="text-center sm:text-left">
                  <p className="text-xs font-bold text-slate-800">
                    คลิกเลือกรูปสลิป หรือลากไฟล์มาวางที่นี่ (เลือกได้ทีละหลายรูปไม่จำกัด · วางด้วย Ctrl+V ได้)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    บันทึกเข้าแทป{' '}
                    <strong className="text-slate-800">
                      {getTransferSlipCategoryLabel(uploadCategory)}
                    </strong>{' '}
                    · วันที่{' '}
                    <strong className="text-slate-700">{formatThaiWorkDate(uploadWorkDate)}</strong>{' '}
                    · จัดเก็บอัตโนมัติบน Google Drive และ Google Sheets
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Failed uploads retry bar */}
          {failedUploads.length > 0 && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-rose-800">
                <div className="flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>อัพโหลดไม่สำเร็จ {failedUploads.length} ไฟล์</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFailedUploads([])}
                  className="text-[11px] font-semibold text-rose-600 hover:text-rose-800 cursor-pointer"
                >
                  ปิดแจ้งเตือน
                </button>
              </div>
              <div className="divide-y divide-rose-200/70">
                {failedUploads.map((item) => (
                  <div key={item.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-rose-900 truncate">{item.fileName}</div>
                      <div className="text-[11px] text-rose-700 truncate">{item.error}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRetryFailedUpload(item)}
                      disabled={Boolean(uploadProgress?.active)}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>ลองใหม่</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Load Error Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-rose-800">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">ไม่สามารถโหลดข้อมูลสลิปโอนรถเงินสดได้</p>
              <p className="text-xs text-rose-700 mt-0.5">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSlips(true)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
          >
            ลองโหลดใหม่
          </button>
        </div>
      )}

      {/* 4. Separated Storage Category Tabs + Work Date Filter + Search */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3.5">
        {/* 4 Separated Storage Tabs */}
        <div
          role="tablist"
          aria-label="แทปแยกจัดเก็บสลิปโอนเงิน"
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-xl tabular-nums"
        >
          {TRANSFER_SLIP_CATEGORIES.map((cat) => {
            const isActive = activeCategoryTab === cat.id;
            const dateCount = categoryStats.dateByCat[cat.id] || 0;
            const totalCount = categoryStats.totalByCat[cat.id] || 0;
            return (
              <button
                key={cat.id}
                id={`tab-transfer-slip-${cat.id}`}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => {
                  setActiveCategoryTab(cat.id);
                  setUploadCategory(cat.id);
                  setSelectedSlipIds(new Set());
                }}
                title={`${cat.label} · วันที่เลือก ${dateCount} รูป · ทั้งหมด ${totalCount} รูป`}
                className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                }`}
              >
                <span className="truncate">{cat.label}</span>
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    isActive ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  {filterWorkDate ? `${dateCount}/${totalCount}` : totalCount}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Work Date Picker */}
          <div className="md:col-span-5">
            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 mb-1">
              <Calendar className="w-3 h-3 text-slate-400" />
              <span>กรองตามวันที่วิ่งงาน</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={filterWorkDate}
                onChange={(e) => {
                  setFilterWorkDate(e.target.value);
                  setSelectedSlipIds(new Set());
                }}
                className="flex-1 h-9 px-3 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => {
                  setFilterWorkDate(getTodayBangkokIso());
                  setSelectedSlipIds(new Set());
                }}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                วันนี้
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilterWorkDate('');
                  setSelectedSlipIds(new Set());
                }}
                className={`h-9 px-3 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  filterWorkDate === ''
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                ทุกวัน
              </button>
            </div>
          </div>

          {/* Search */}
          <div className="md:col-span-7">
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              ค้นหาชื่อผู้รับงาน / หมายเหตุ
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="พิมพ์ชื่อผู้รับงาน หรือหมายเหตุ..."
                className="w-full h-9 pl-8 pr-7 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="ล้างคำค้นหา"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Quick Work-Date Switcher Buttons (only dates that have slips) */}
        {dateSummaries.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-1 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap mr-1">
              วันที่มีสลิป:
            </span>
            {dateSummaries.slice(0, 14).map((d) => {
              const active = filterWorkDate === d.date;
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => {
                    setFilterWorkDate(d.date);
                    setSelectedSlipIds(new Set());
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {formatThaiWorkDate(d.date)} ({d.count})
                </button>
              );
            })}
          </div>
        )}

        {/* Quiet Metadata Summary & Selection Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
          <div className="tabular-nums">
            แทป: <strong className="text-slate-900">{activeCategoryLabel}</strong> · วันที่:{' '}
            <strong className="text-slate-900">{activeWorkDateLabel}</strong> · แสดง{' '}
            <strong className="text-slate-900">{filteredSlips.length.toLocaleString('th-TH')}</strong> สลิป · จัดพิมพ์ได้{' '}
            <strong className="text-slate-900">{Math.ceil(filteredSlips.length / 4)}</strong> หน้า A4 (4 รูป/หน้า)
          </div>

          {filteredSlips.length > 0 && (
            <div className="flex items-center gap-3">
              {selectedSlipIds.size > 0 ? (
                <>
                  <span className="font-semibold text-blue-700 tabular-nums">
                    เลือกไว้ {selectedSlipIds.size} รูป
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSlipIds(new Set())}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    ล้างการเลือก
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setSelectedSlipIds(new Set(filteredSlips.map((s) => s.id)))}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  เลือกทุกรูปในหน้านี้
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 5. Slip Gallery */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse"
            >
              <div className="aspect-[3/4] bg-slate-100" />
              <div className="p-3 space-y-2">
                <div className="h-3.5 w-2/3 bg-slate-200 rounded" />
                <div className="h-3 w-1/2 bg-slate-100 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredSlips.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 py-14 px-6 text-center">
          <ImageIcon className="w-9 h-9 text-slate-300 mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-700">
            ยังไม่มีรูปสลิปในแทป &ldquo;{activeCategoryLabel}&rdquo; ({activeWorkDateLabel})
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {canEdit
              ? 'เลือกรูปสลิปในช่องอัพโหลดด้านบน หรือเปลี่ยนวันที่เพื่อดูสลิปวันอื่นในแทปนี้'
              : 'ลองเปลี่ยนวันที่หรือแทปจัดเก็บเพื่อดูรายการสลิป'}
          </p>
          <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setUploadCategory(activeCategoryTab);
                  if (filterWorkDate) setUploadWorkDate(filterWorkDate);
                  fileInputRef.current?.click();
                }}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>อัพโหลดเข้าแทป {activeCategoryLabel}</span>
              </button>
            )}
            {filterWorkDate && slipsInActiveTab.length > 0 && (
              <button
                type="button"
                onClick={() => setFilterWorkDate('')}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                ดูสลิปทุกวันที่ในแทปนี้ ({slipsInActiveTab.length})
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredSlips.map((slip, idx) => {
            const imgSrc = resolveSlipImageSrc(slip);
            const isBroken = brokenImgIds[slip.id];
            const isSelected = selectedSlipIds.has(slip.id);
            const seq = idx + 1;

            return (
              <div
                key={slip.id}
                className={`bg-white rounded-2xl border overflow-hidden flex flex-col transition-colors ${
                  isSelected ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
                }`}
              >
                {/* Slip Image Area */}
                <div className="relative aspect-[3/4] bg-slate-50 flex items-center justify-center overflow-hidden group">
                  {imgSrc && !isBroken ? (
                    <img
                      src={imgSrc}
                      alt={slip.driverName || `สลิปโอนเงินรถจ้าง #${seq}`}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onError={() =>
                        setBrokenImgIds((prev) => ({ ...prev, [slip.id]: true }))
                      }
                      onClick={() => setLightboxSlipId(slip.id)}
                      className="w-full h-full object-contain p-2 cursor-zoom-in"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center p-4 text-center text-slate-400">
                      <ImageIcon className="w-8 h-8 mb-2" />
                      <span className="text-xs font-medium text-slate-500">
                        ไม่สามารถโหลดตัวอย่างรูปได้
                      </span>
                      {slip.webViewLink && (
                        <a
                          href={slip.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                        >
                          <span>เปิดใน Google Drive</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Select Checkbox (Top Left) */}
                  <button
                    type="button"
                    onClick={() => handleToggleSelectSlip(slip.id)}
                    aria-label={isSelected ? 'ยกเลิกการเลือกสลิปนี้' : 'เลือกสลิปนี้สำหรับพิมพ์'}
                    className={`absolute top-2.5 left-2.5 w-6 h-6 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white/90 border-slate-300 text-transparent hover:border-blue-500'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>

                  {/* Zoom Button (Top Right on hover) */}
                  <button
                    type="button"
                    onClick={() => setLightboxSlipId(slip.id)}
                    className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    aria-label="ดูรูปขนาดเต็ม"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Metadata Footer */}
                <div className="p-3 border-t border-slate-100 flex-1 flex flex-col justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <p
                        className="text-xs font-bold text-slate-900 truncate"
                        title={slip.driverName || `สลิปที่ #${seq}`}
                      >
                        <span className="text-slate-400 font-mono mr-1">#{seq}</span>
                        {slip.driverName || 'ไม่ระบุผู้รับงาน'}
                      </p>
                      <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                        {formatThaiWorkDate(slip.workDate)}
                      </span>
                    </div>
                    {slip.note && (
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={slip.note}>
                        {slip.note}
                      </p>
                    )}
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-400">
                    <span className="truncate">{slip.uploadedBy || 'เจ้าหน้าที่'}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {slip.webViewLink && (
                        <a
                          href={slip.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors"
                          title="เปิดต้นฉบับใน Google Drive"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleStartEdit(slip)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                          title="แก้ไขข้อมูลสลิป"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeletingSlip(slip)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="ลบสลิป"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 6. Print Preview Modal (A4 Portrait · 4 Slips per Page 2x2) */}
      {isPrintPreviewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  ตัวอย่างก่อนพิมพ์สลิป — {activeCategoryLabel} (4 รูป / หน้า A4 แนวตั้ง)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  แทป: {activeCategoryLabel} · วันที่: {activeWorkDateLabel} · ทั้งหมด {slipsToPrint.length} รูป · แบ่งเป็น{' '}
                  {printPages.length} หน้า A4
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPrintPreviewOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Print Action Toolbar */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                จัดวางอัตโนมัติ 4 รูปต่อ 1 แผ่น A4 แนวตั้ง (2×2) คงสัดส่วนภาพเดิมไม่ตัดขอบ · สามารถเลือก <strong>Save as PDF</strong> ในหน้าต่างพิมพ์เพื่อบันทึกเป็นไฟล์ PDF ได้
              </p>
              <button
                type="button"
                disabled={isPrinting || slipsToPrint.length === 0}
                onClick={() => void handlePrintNow()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isPrinting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>กำลังเตรียมรูปสำหรับพิมพ์...</span>
                  </>
                ) : (
                  <>
                    <Printer className="w-3.5 h-3.5" />
                    <span>สั่งพิมพ์ทันที ({printPages.length} หน้า A4)</span>
                  </>
                )}
              </button>
            </div>

            {/* Visual A4 Pages Preview */}
            <div className="p-6 overflow-y-auto bg-slate-100 space-y-6">
              {printPages.map((pageSlips, pageIdx) => {
                const startIdx = pageIdx * 4;
                return (
                  <div
                    key={pageIdx}
                    className="bg-white border border-slate-300 shadow-sm mx-auto w-full max-w-[680px] aspect-[210/297] p-6 flex flex-col"
                  >
                    {/* Page Header */}
                    <div className="flex items-end justify-between border-b-2 border-slate-900 pb-2 mb-3 shrink-0">
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          หลักฐานการโอนเงิน — {activeCategoryLabel}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด · วันที่วิ่งงาน:{' '}
                          <strong className="text-slate-900">{activeWorkDateLabel}</strong>
                        </div>
                      </div>
                      <div className="text-right text-[10px] text-slate-500 tabular-nums">
                        <div className="text-xs font-bold text-slate-900">
                          หน้า {pageIdx + 1} / {printPages.length}
                        </div>
                        <div>ทั้งหมด {slipsToPrint.length} สลิป</div>
                      </div>
                    </div>

                    {/* 2x2 Grid */}
                    <div className="flex-1 min-h-0 grid grid-cols-2 grid-rows-2 gap-3">
                      {Array.from({ length: 4 }, (_, slotIdx) => {
                        const slip = pageSlips[slotIdx];
                        if (!slip) {
                          return (
                            <div
                              key={slotIdx}
                              className="rounded-lg border border-dashed border-slate-200/80 bg-slate-50/30"
                            />
                          );
                        }
                        const seq = startIdx + slotIdx + 1;
                        return (
                          <div
                            key={slip.id}
                            className="rounded-lg border border-slate-300 p-2 flex flex-col min-h-0 overflow-hidden bg-white"
                          >
                            <div className="flex-1 min-h-0 bg-slate-50 rounded flex items-center justify-center overflow-hidden p-1">
                              <img
                                src={resolveSlipImageSrc(slip)}
                                alt={slip.driverName || `สลิป #${seq}`}
                                referrerPolicy="no-referrer"
                                className="max-w-full max-h-full w-auto h-auto object-contain"
                              />
                            </div>
                            <div className="mt-1.5 pt-1.5 border-t border-slate-200 shrink-0">
                              <div className="flex items-baseline justify-between gap-1 text-[10px]">
                                <span className="font-bold text-slate-900 truncate">
                                  #{seq} · {slip.driverName || `สลิปที่ ${seq}`}
                                </span>
                                <span className="text-slate-500 tabular-nums shrink-0">
                                  {formatThaiWorkDate(slip.workDate)}
                                </span>
                              </div>
                              {slip.note && (
                                <div className="text-[9.5px] text-slate-600 truncate">
                                  หมายเหตุ: {slip.note}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 7. Lightbox Image Viewer Modal */}
      {lightboxSlip && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxSlipId(null)}
        >
          <div
            className="relative max-w-3xl w-full max-h-[90vh] flex flex-col bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">
                  #{lightboxIndex + 1} · {lightboxSlip.driverName || 'ไม่ระบุผู้รับงาน'}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {getTransferSlipCategoryLabel(lightboxSlip.category)} · วันที่{' '}
                  {formatThaiWorkDate(lightboxSlip.workDate)}
                  {lightboxSlip.note ? ` · ${lightboxSlip.note}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {lightboxSlip.webViewLink && (
                  <a
                    href={lightboxSlip.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Drive</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxSlipId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 min-h-0 bg-slate-900 flex items-center justify-center p-4 overflow-auto">
              <img
                src={resolveSlipImageSrc(lightboxSlip)}
                alt={lightboxSlip.driverName || 'สลิปโอนเงินรถจ้าง'}
                referrerPolicy="no-referrer"
                className="max-h-[72vh] max-w-full object-contain rounded"
              />

              {lightboxIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setLightboxSlipId(filteredSlips[lightboxIndex - 1].id)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white text-slate-900 shadow cursor-pointer"
                  aria-label="รูปก่อนหน้า"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {lightboxIndex < filteredSlips.length - 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxSlipId(filteredSlips[lightboxIndex + 1].id)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white text-slate-900 shadow cursor-pointer"
                  aria-label="รูปถัดไป"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 8. Edit Slip Metadata Modal */}
      {editingSlip && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">แก้ไขข้อมูลสลิปโอนรถเงินสด</h3>
              <button
                type="button"
                onClick={() => setEditingSlip(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label
                  htmlFor="select-edit-slip-category"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  แทปจัดเก็บ / หมวดหมู่ <span className="text-rose-600">*</span>
                </label>
                <select
                  id="select-edit-slip-category"
                  value={editCategory}
                  onChange={(e) =>
                    setEditCategory(e.target.value as HiredTransferSlipCategory)
                  }
                  className="w-full h-9 px-3 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  {TRANSFER_SLIP_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  วันที่วิ่งงาน / วันที่โอน <span className="text-rose-600">*</span>
                </label>
                <input
                  type="date"
                  value={editWorkDate}
                  onChange={(e) => setEditWorkDate(e.target.value)}
                  className="w-full h-9 px-3 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ชื่อผู้รับงาน (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  list="hired-slip-driver-suggestions"
                  value={editDriverName}
                  onChange={(e) => setEditDriverName(e.target.value)}
                  placeholder="ชื่อผู้รับงาน..."
                  className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  หมายเหตุ (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="หมายเหตุเพิ่มเติม..."
                  className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingSlip(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isSavingEdit || !editWorkDate}
                onClick={() => void handleSaveEdit()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSavingEdit ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. Delete Confirmation Modal */}
      {deletingSlip && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">ยืนยันการลบสลิปโอนเงิน</h3>
              <p className="text-xs text-slate-600">
                ต้องการลบสลิปของ{' '}
                <strong className="text-slate-900">
                  {deletingSlip.driverName || 'ไม่ระบุผู้รับงาน'}
                </strong>{' '}
                (วันที่วิ่งงาน {formatThaiWorkDate(deletingSlip.workDate)}) ใช่หรือไม่? ระบบจะลบข้อมูลออกจาก Google Sheets และย้ายไฟล์ใน Google Drive ลงถังขยะ
              </p>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingSlip(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isDeleting ? 'กำลังลบ...' : 'ยืนยันลบสลิป'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
