import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Crop,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Monitor,
  PenTool,
  RotateCcw,
  Share2,
  Undo2,
  X,
} from 'lucide-react';
import {
  buildScreenshotFilename,
  canShareImageFiles,
  captureAppScreen,
  captureNativeDisplayScreen,
  copyImageDataUrlToClipboard,
  downloadImageDataUrl,
  ScreenCaptureMode,
  shareImageDataUrl,
  supportsNativeDisplayCapture,
} from '../utils/screenCapture';
import { CLOSE_GLOBAL_POPUPS_EVENT_NAME } from './SaveSuccessModal';

const FAB_POS_STORAGE_KEY = 'iora_screen_capture_fab_pos_v1';
const FAB_VISIBLE_STORAGE_KEY = 'iora_screen_capture_fab_visible_v1';
const TRIGGER_CAPTURE_EVENT = 'iora_trigger_screen_capture';

export function triggerAppScreenCapture(mode: ScreenCaptureMode = 'viewport'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(TRIGGER_CAPTURE_EVENT, { detail: { mode } }));
}

interface ScreenCaptureHeaderButtonProps {
  className?: string;
}

/**
 * Compact capture icon button for the top dark-navy app header bar.
 */
export const ScreenCaptureHeaderButton: React.FC<ScreenCaptureHeaderButtonProps> = ({
  className = '',
}) => {
  return (
    <button
      type="button"
      data-screenshot-ignore="true"
      onClick={() => triggerAppScreenCapture('viewport')}
      title="แคปภาพหน้าจอ (Alt+S)"
      aria-label="แคปภาพหน้าจอ"
      className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-200 hover:text-white hover:bg-white/[0.08] active:bg-white/[0.14] transition-colors cursor-pointer shrink-0 ${className}`}
    >
      <Camera className="w-[18px] h-[18px]" />
    </button>
  );
};

interface ScreenCaptureWidgetProps {
  activePageTitle?: string;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

interface FabPosition {
  x: number;
  y: number;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getDefaultFabPosition(): FabPosition {
  if (typeof window === 'undefined') return { x: 20, y: 420 };
  const size = 48;
  const marginX = 18;
  // Position neatly above the bottom-right FloatingMessengerDock button
  const marginBottom = window.innerWidth < 1024 ? 148 : 96;
  return {
    x: Math.max(12, window.innerWidth - size - marginX),
    y: Math.max(76, window.innerHeight - size - marginBottom),
  };
}

function clampFabPosition(pos: FabPosition): FabPosition {
  if (typeof window === 'undefined') return pos;
  const size = 48;
  const pad = 10;
  return {
    x: Math.min(Math.max(pad, pos.x), Math.max(pad, window.innerWidth - size - pad)),
    y: Math.min(Math.max(68, pos.y), Math.max(68, window.innerHeight - size - pad)),
  };
}

function loadSavedFabPosition(): FabPosition {
  try {
    const raw = localStorage.getItem(FAB_POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return clampFabPosition(parsed);
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultFabPosition();
}

function loadSavedFabVisible(): boolean {
  try {
    const raw = localStorage.getItem(FAB_VISIBLE_STORAGE_KEY);
    if (raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return true;
}

const TAB_TITLE_THAI_MAP: Record<string, string> = {
  dashboard: 'สรุปยอดขาย',
  orders: 'รายการออเดอร์',
  new_order: 'ลงออเดอร์ใหม่',
  sales_billing: 'คิวเปิดบิล',
  customer_receivables: 'ลูกหนี้การค้า',
  customers: 'ข้อมูลลูกค้า',
  checkin: 'เช็คอินหน้าร้าน',
  sales_mileage: 'บันทึกเลขไมล์',
  expenses: 'บันทึกค่าใช้จ่าย',
  logistics_dashboard: 'สรุปจัดส่ง',
  logistics: 'แผนจัดส่งงานเซลล์',
  logistics_sales: 'แผนจัดส่งงานเซลล์',
  logistics_online: 'แผนจัดส่งออนไลน์',
  driver_jobs: 'งานจัดส่งของฉัน',
  driver_map: 'แผนที่ลูกค้า',
  driver_summary: 'สรุปผลการจัดส่ง',
  driver_expenses: 'ค่าใช้จ่ายคนขับ',
  store_daily_stock: 'นับสต๊อคประจำวัน',
  store_warehouse_sales: 'ขายหน้าโกดัง',
  store_paper_purchase: 'กระดาษรองน้ำ',
  fleet_vehicles: 'จัดการรถขนส่ง',
  deposits: 'เงินประกันรถร่วม',
  hired_vehicles: 'ค่าจ้างรถร่วม',
  partner_trip_fees: 'เที่ยวรถร่วม',
  company_trip_fees: 'เที่ยวรถบริษัท',
  hired_transfer_slips: 'สลิปโอนรถเงินสด',
  maintenance: 'ซ่อมบำรุงรถ',
  online_delivery: 'จัดส่งออนไลน์',
  online_customer_cases: 'เคสลูกค้าออนไลน์',
  chat_lounge: 'ห้องแชทและประชุม',
  location_tracking: 'ติดตามพิกัด',
  export: 'ส่งออกรายงาน',
  routes: 'สายเยี่ยมลูกค้า',
  users: 'จัดการผู้ใช้งาน',
  audit_log: 'ประวัติการใช้งาน',
  settings: 'ตั้งค่าระบบ',
};

export const ScreenCaptureWidget: React.FC<ScreenCaptureWidgetProps> = ({
  activePageTitle = 'หน้าจอระบบ',
  onShowToast,
}) => {
  const displayPageTitle = TAB_TITLE_THAI_MAP[activePageTitle] || activePageTitle || 'หน้าจอระบบ';
  const [isFabVisible, setIsFabVisible] = useState<boolean>(() => loadSavedFabVisible());
  const [fabPos, setFabPos] = useState<FabPosition>(() => loadSavedFabPosition());
  const [isDraggingFab, setIsDraggingFab] = useState<boolean>(false);

  const [isCapturing, setIsCapturing] = useState<boolean>(false);
  const [showFlash, setShowFlash] = useState<boolean>(false);

  // Preview / Editor state
  const [originalDataUrl, setOriginalDataUrl] = useState<string | null>(null);
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [currentDataUrl, setCurrentDataUrl] = useState<string | null>(null);
  const [imageDims, setImageDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [activeTool, setActiveTool] = useState<'none' | 'crop' | 'draw'>('none');
  const [copiedJustNow, setCopiedJustNow] = useState<boolean>(false);
  const [isSharing, setIsSharing] = useState<boolean>(false);

  // Crop selection (normalized 0..1 relative to preview canvas)
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);

  // Drawing canvas ref (overlays preview image when activeTool === 'draw')
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const lastDrawPointRef = useRef<{ x: number; y: number } | null>(null);

  // Dragging refs for Floating Capture Button
  const dragPointerRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const toggleFabVisible = useCallback((next: boolean) => {
    setIsFabVisible(next);
    try {
      localStorage.setItem(FAB_VISIBLE_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  // Keep floating button inside viewport when resizing window
  useEffect(() => {
    const onResize = () => {
      setFabPos((prev) => clampFabPosition(prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const openPreviewWithResult = useCallback((dataUrl: string, width: number, height: number) => {
    setOriginalDataUrl(dataUrl);
    setCurrentDataUrl(dataUrl);
    setHistoryStack([]);
    setImageDims({ width, height });
    setActiveTool('none');
    setCropRect(null);
    setCopiedJustNow(false);
  }, []);

  const performCapture = useCallback(
    async (mode: ScreenCaptureMode | 'display' = 'viewport') => {
      if (isCapturing) return;
      setIsCapturing(true);
      try {
        // Brief flash feedback for app-screen captures
        if (mode !== 'display') {
          setShowFlash(true);
          await new Promise((r) => setTimeout(r, 90));
          setShowFlash(false);
          await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        }

        const result =
          mode === 'display'
            ? await captureNativeDisplayScreen()
            : await captureAppScreen({ mode });

        openPreviewWithResult(result.dataUrl, result.width, result.height);
      } catch (err: any) {
        // Ignore user cancelling getDisplayMedia picker
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
          return;
        }
        onShowToast?.(
          'error',
          'แคปภาพหน้าจอไม่สำเร็จ',
          err?.message || 'เกิดข้อผิดพลาดขณะจับภาพหน้าจอ กรุณาลองใหม่อีกครั้ง'
        );
      } finally {
        setShowFlash(false);
        setIsCapturing(false);
      }
    },
    [isCapturing, onShowToast, openPreviewWithResult]
  );

  // Listen for Header button trigger & Alt+S shortcut
  useEffect(() => {
    const handleTrigger = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      const mode: ScreenCaptureMode = detail?.mode === 'fullpage' ? 'fullpage' : 'viewport';
      void performCapture(mode);
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        void performCapture('viewport');
      } else if (ev.key === 'Escape' && currentDataUrl) {
        setCurrentDataUrl(null);
        setOriginalDataUrl(null);
        setHistoryStack([]);
        setActiveTool('none');
        setCropRect(null);
      }
    };
    window.addEventListener(TRIGGER_CAPTURE_EVENT, handleTrigger);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener(TRIGGER_CAPTURE_EVENT, handleTrigger);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [performCapture, currentDataUrl]);

  // Floating button pointer handlers (drag vs tap)
  const handleFabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragPointerRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: fabPos.x,
      originY: fabPos.y,
      moved: false,
    };
  };

  const handleFabPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragPointerRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) >= 6) {
      drag.moved = true;
      setIsDraggingFab(true);
    }
    if (drag.moved) {
      const next = clampFabPosition({ x: drag.originX + dx, y: drag.originY + dy });
      setFabPos(next);
    }
  };

  const handleFabPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragPointerRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragPointerRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.moved) {
      setIsDraggingFab(false);
      try {
        localStorage.setItem(FAB_POS_STORAGE_KEY, JSON.stringify(fabPos));
      } catch {
        // ignore
      }
    } else {
      void performCapture('viewport');
    }
  };

  // Sync drawing overlay canvas dimensions whenever entering draw mode or image changes
  useEffect(() => {
    if (activeTool !== 'draw' || !currentDataUrl) return;
    const canvas = previewCanvasRef.current;
    const img = previewImgRef.current;
    if (!canvas || !img) return;

    const loadIntoCanvas = () => {
      const w = img.naturalWidth || imageDims.width || 1200;
      const h = img.naturalHeight || imageDims.height || 800;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
      }
    };

    if (img.complete && img.naturalWidth > 0) {
      loadIntoCanvas();
    } else {
      img.onload = loadIntoCanvas;
    }
  }, [activeTool, currentDataUrl, imageDims.width, imageDims.height]);

  // Freehand red pen draw handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDrawStart = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'draw') return;
    const pt = getCanvasPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    lastDrawPointRef.current = pt;
    if (currentDataUrl) {
      setHistoryStack((prev) => [...prev.slice(-9), currentDataUrl]);
    }
  };

  const handleDrawMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activeTool !== 'draw') return;
    const canvas = previewCanvasRef.current;
    const pt = getCanvasPoint(e);
    const prev = lastDrawPointRef.current;
    if (!canvas || !pt || !prev) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = Math.max(3, Math.round(canvas.width / 260));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastDrawPointRef.current = pt;
  };

  const handleDrawEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastDrawPointRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const canvas = previewCanvasRef.current;
    if (canvas) {
      setCurrentDataUrl(canvas.toDataURL('image/png'));
    }
  };

  // Crop selection pointer handlers (normalized 0..1)
  const getNormalizedOverlayPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool !== 'crop') return;
    const pt = getNormalizedOverlayPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    cropStartRef.current = pt;
    setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeTool !== 'crop' || !cropStartRef.current) return;
    const pt = getNormalizedOverlayPoint(e);
    if (!pt) return;
    const start = cropStartRef.current;
    setCropRect({
      x: Math.min(start.x, pt.x),
      y: Math.min(start.y, pt.y),
      w: Math.abs(pt.x - start.x),
      h: Math.abs(pt.y - start.y),
    });
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropStartRef.current) return;
    cropStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleApplyCrop = () => {
    if (!cropRect || cropRect.w < 0.02 || cropRect.h < 0.02 || !currentDataUrl) {
      onShowToast?.('info', 'กรุณาลากเลือกพื้นที่', 'ลากคลุมบริเวณที่ต้องการครอบตัดบนรูปภาพก่อน');
      return;
    }
    const img = previewImgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;

    const sx = Math.round(cropRect.x * img.naturalWidth);
    const sy = Math.round(cropRect.y * img.naturalHeight);
    const sw = Math.max(10, Math.round(cropRect.w * img.naturalWidth));
    const sh = Math.max(10, Math.round(cropRect.h * img.naturalHeight));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const croppedUrl = canvas.toDataURL('image/png');
    setHistoryStack((prev) => [...prev.slice(-9), currentDataUrl]);
    setCurrentDataUrl(croppedUrl);
    setImageDims({ width: sw, height: sh });
    setCropRect(null);
    setActiveTool('none');
  };

  const handleUndo = () => {
    if (historyStack.length === 0) return;
    const previous = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    setCurrentDataUrl(previous);
    setCropRect(null);
    const temp = new Image();
    temp.onload = () => setImageDims({ width: temp.naturalWidth, height: temp.naturalHeight });
    temp.src = previous;
  };

  const handleResetOriginal = () => {
    if (!originalDataUrl) return;
    setCurrentDataUrl(originalDataUrl);
    setHistoryStack([]);
    setCropRect(null);
    setActiveTool('none');
    const temp = new Image();
    temp.onload = () => setImageDims({ width: temp.naturalWidth, height: temp.naturalHeight });
    temp.src = originalDataUrl;
  };

  const handleCopyScreenshot = async () => {
    if (!currentDataUrl) return;
    try {
      const ok = await copyImageDataUrlToClipboard(currentDataUrl);
      if (ok) {
        setCopiedJustNow(true);
        setTimeout(() => setCopiedJustNow(false), 1800);
        onShowToast?.('success', 'คัดลอกรูปภาพแล้ว', 'กดวาง (Ctrl+V) ใน LINE หรือห้องแชทได้ทันที');
      } else {
        onShowToast?.(
          'info',
          'เบราว์เซอร์ไม่รองรับการคัดลอกรูป',
          'กรุณากดปุ่ม "ดาวน์โหลด PNG" เพื่อบันทึกภาพแทน'
        );
      }
    } catch (err: any) {
      onShowToast?.(
        'error',
        'คัดลอกรูปภาพไม่สำเร็จ',
        err?.message || 'กรุณากดปุ่ม "ดาวน์โหลด PNG" เพื่อบันทึกภาพลงเครื่อง'
      );
    }
  };

  const handleDownloadScreenshot = () => {
    if (!currentDataUrl) return;
    const filename = buildScreenshotFilename(displayPageTitle);
    downloadImageDataUrl(currentDataUrl, filename);
    onShowToast?.('success', 'บันทึกรูปหน้าจอแล้ว', filename);
  };

  const handleShareScreenshot = async () => {
    if (!currentDataUrl || isSharing) return;
    setIsSharing(true);
    try {
      const filename = buildScreenshotFilename(displayPageTitle);
      const shared = await shareImageDataUrl(
        currentDataUrl,
        filename,
        `ภาพหน้าจอ - ${displayPageTitle}`
      );
      if (!shared) {
        handleDownloadScreenshot();
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        onShowToast?.('error', 'แชร์รูปภาพไม่สำเร็จ', 'ระบบจะบันทึกเป็นไฟล์ PNG ให้แทน');
        handleDownloadScreenshot();
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleCloseModal = useCallback(() => {
    setCurrentDataUrl(null);
    setOriginalDataUrl(null);
    setHistoryStack([]);
    setActiveTool('none');
    setCropRect(null);
  }, []);

  useEffect(() => {
    const handleGlobalClose = () => handleCloseModal();
    window.addEventListener(CLOSE_GLOBAL_POPUPS_EVENT_NAME, handleGlobalClose);
    return () => window.removeEventListener(CLOSE_GLOBAL_POPUPS_EVENT_NAME, handleGlobalClose);
  }, [handleCloseModal]);

  const handleRecapture = (mode: ScreenCaptureMode | 'display') => {
    handleCloseModal();
    setTimeout(() => {
      void performCapture(mode);
    }, 160);
  };

  return (
    <>
      {/* Camera Flash Effect */}
      {showFlash && (
        <div
          data-screenshot-ignore="true"
          data-allow-fullscreen-flash="true"
          className="fixed inset-0 z-[3700] bg-white/80 pointer-events-none transition-opacity duration-100"
        />
      )}

      {/* Draggable Floating Capture Icon on App Screen */}
      {isFabVisible && !currentDataUrl && (
        <div
          data-screenshot-ignore="true"
          style={{
            transform: `translate3d(${fabPos.x}px, ${fabPos.y}px, 0)`,
          }}
          className="fixed top-0 left-0 z-[3490] group select-none touch-none"
        >
          <button
            type="button"
            disabled={isCapturing}
            onPointerDown={handleFabPointerDown}
            onPointerMove={handleFabPointerMove}
            onPointerUp={handleFabPointerUp}
            onPointerCancel={handleFabPointerUp}
            title="แตะเพื่อแคปภาพหน้าจอ · ลากเพื่อย้ายตำแหน่ง (Alt+S)"
            aria-label="แคปภาพหน้าจอ"
            className={`w-12 h-12 rounded-2xl bg-[#12376A] hover:bg-[#19488A] text-white border border-white/25 shadow-lg shadow-slate-900/25 flex items-center justify-center transition-transform ${
              isDraggingFab ? 'scale-105 cursor-grabbing ring-4 ring-blue-400/35' : 'cursor-pointer active:scale-95'
            }`}
          >
            {isCapturing ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Camera className="w-5 h-5" />
            )}
          </button>

          {/* Subtle Hide Floating Icon button on hover (desktop) */}
          {!isDraggingFab && !isCapturing && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFabVisible(false);
                onShowToast?.(
                  'info',
                  'ซ่อนปุ่มแคปลอยแล้ว',
                  'ยังสามารถกดไอคอนกล้องที่แถบด้านบน หรือกด Alt+S เพื่อแคปหน้าจอได้ตลอดเวลา'
                );
              }}
              title="ซ่อนไอคอนลอย (เรียกคืนได้จากหน้าต่างแคปหน้าจอ)"
              aria-label="ซ่อนปุ่มแคปหน้าจอลอย"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900/85 hover:bg-rose-600 text-white border border-white/30 flex items-center justify-center cursor-pointer shadow-xs"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      )}

      {/* Screenshot Preview, Crop & Annotate Modal */}
      {currentDataUrl && (
        <div
          role="dialog"
          aria-modal="true"
          data-screenshot-ignore="true"
          className="fixed inset-0 z-[3650] bg-slate-950/80 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
          onClick={handleCloseModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-fit min-w-[min(100%,340px)] max-w-[min(100%,56rem)] max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[#12376A] text-white flex items-center justify-center shrink-0">
                  <Camera className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 leading-snug break-words">
                    ภาพหน้าจอที่แคปได้ — {displayPageTitle}
                  </h2>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums break-words">
                    {imageDims.width > 0 ? `${imageDims.width} × ${imageDims.height} px` : 'PNG'}
                    {activeTool === 'crop' && ' · ลากคลุมพื้นที่ที่ต้องการครอบตัด'}
                    {activeTool === 'draw' && ' · ลากนิ้วหรือเมาส์เพื่อวาดเน้นสีแดง'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleFabVisible(!isFabVisible)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  title="เปิดหรือซ่อนไอคอนแคปหน้าจอลอยบนหน้าแอพ"
                >
                  {isFabVisible ? (
                    <>
                      <Eye className="w-3.5 h-3.5 text-blue-600" />
                      <span>แสดงไอคอนลอย</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                      <span>ซ่อนไอคอนลอย</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label="ปิดหน้าต่าง"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Compact Edit & Capture Mode Toolbar */}
            <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCropRect(null);
                    setActiveTool((prev) => (prev === 'crop' ? 'none' : 'crop'));
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                    activeTool === 'crop'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Crop className="w-3.5 h-3.5" />
                  <span>ครอบตัด</span>
                </button>

                {activeTool === 'crop' && cropRect && cropRect.w > 0.02 && cropRect.h > 0.02 && (
                  <button
                    type="button"
                    onClick={handleApplyCrop}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>ยืนยันครอบตัด</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setCropRect(null);
                    setActiveTool((prev) => (prev === 'draw' ? 'none' : 'draw'));
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                    activeTool === 'draw'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>วาดเน้น</span>
                </button>

                {historyStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    title="ย้อนกลับ 1 ขั้นตอน"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>ย้อนกลับ</span>
                  </button>
                )}

                {originalDataUrl && currentDataUrl !== originalDataUrl && (
                  <button
                    type="button"
                    onClick={handleResetOriginal}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>ต้นฉบับ</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleRecapture('fullpage')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  title="แคปทั้งหน้าแบบเต็มความยาวแนวตั้ง"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>แคปทั้งหน้ายาว</span>
                </button>
                {supportsNativeDisplayCapture() && (
                  <button
                    type="button"
                    onClick={() => handleRecapture('display')}
                    className="hidden sm:inline-flex px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold items-center gap-1.5 cursor-pointer"
                    title="เลือกแคปหน้าต่างหรือทั้งหน้าจอคอมพิวเตอร์"
                  >
                    <Monitor className="w-3.5 h-3.5 text-slate-500" />
                    <span>แคปทั้งจอ OS</span>
                  </button>
                )}
              </div>
            </div>

            {/* Main Image Preview / Crop / Draw Canvas Area */}
            <div className="flex-1 min-h-0 overflow-auto bg-slate-900/95 p-3 sm:p-5 flex items-center justify-center">
              <div className="relative inline-block max-w-full select-none">
                <img
                  ref={previewImgRef}
                  src={currentDataUrl}
                  alt="ภาพหน้าจอที่แคปได้"
                  draggable={false}
                  className={`max-h-[60vh] max-w-full w-auto h-auto rounded-lg shadow-xl border border-white/10 block ${
                    activeTool === 'draw' ? 'opacity-0 pointer-events-none' : ''
                  }`}
                />

                {/* Freehand Draw Overlay Canvas */}
                {activeTool === 'draw' && (
                  <canvas
                    ref={previewCanvasRef}
                    onPointerDown={handleDrawStart}
                    onPointerMove={handleDrawMove}
                    onPointerUp={handleDrawEnd}
                    onPointerCancel={handleDrawEnd}
                    className="absolute inset-0 w-full h-full rounded-lg cursor-crosshair touch-none"
                  />
                )}

                {/* Interactive Crop Overlay */}
                {activeTool === 'crop' && (
                  <div
                    onPointerDown={handleCropPointerDown}
                    onPointerMove={handleCropPointerMove}
                    onPointerUp={handleCropPointerUp}
                    onPointerCancel={handleCropPointerUp}
                    className="absolute inset-0 cursor-crosshair touch-none rounded-lg overflow-hidden bg-slate-950/35"
                  >
                    {cropRect && cropRect.w > 0.005 && cropRect.h > 0.005 && (
                      <div
                        style={{
                          left: `${cropRect.x * 100}%`,
                          top: `${cropRect.y * 100}%`,
                          width: `${cropRect.w * 100}%`,
                          height: `${cropRect.h * 100}%`,
                        }}
                        className="absolute border-2 border-blue-400 bg-white/10 shadow-[0_0_0_9999px_rgba(15,23,42,0.55)] pointer-events-none"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Footer Action Buttons */}
            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRecapture('viewport')}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>แคปใหม่</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleFabVisible(!isFabVisible)}
                  className="sm:hidden px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isFabVisible ? <Eye className="w-3.5 h-3.5 text-blue-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                  <span>ไอคอนลอย</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyScreenshot()}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  {copiedJustNow ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>คัดลอกรูปภาพ</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadScreenshot}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ดาวน์โหลด PNG</span>
                </button>

                {canShareImageFiles() && (
                  <button
                    type="button"
                    disabled={isSharing}
                    onClick={() => void handleShareScreenshot()}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Share2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>แชร์</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
