import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CheckCircle2,
  Link2,
  Loader2,
  ScanBarcode,
  Search,
  SwitchCamera,
  X,
  AlertCircle,
} from 'lucide-react';
import type { Product } from '../types';

interface WarehouseBarcodeScannerModalProps {
  isOpen: boolean;
  products: Product[];
  customBarcodeMap: Record<string, string>;
  onBindCustomBarcode: (code: string, productId: string) => void;
  onProductScanned: (product: Product, scannedCode: string) => void;
  onClose: () => void;
}

const READER_ELEMENT_ID = 'warehouse-pos-barcode-reader';

function playScanBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // Ignore audio context restrictions
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(60);
    }
  } catch {
    // Ignore vibration errors
  }
}

export function resolveProductByBarcode(
  rawCode: string,
  products: Product[],
  customBarcodeMap: Record<string, string>
): Product | undefined {
  const code = String(rawCode || '').trim();
  if (!code) return undefined;
  const upper = code.toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, '');

  // 1. Custom mapped barcode
  const mappedId = customBarcodeMap[upper] || customBarcodeMap[compact] || customBarcodeMap[code];
  if (mappedId) {
    const found = products.find((p) => p.id === mappedId);
    if (found) return found;
  }

  // 2. Exact SKU or Product ID match
  const exact = products.find((p) => {
    const pSku = String(p.sku || '').trim().toUpperCase();
    const pId = String(p.id || '').trim().toUpperCase();
    return pSku === upper || pId === upper || (compact && pSku.replace(/[^A-Z0-9]/g, '') === compact);
  });
  if (exact) return exact;

  // 3. Partial SKU match (if scanned code contains SKU or SKU contains scanned code, min 4 chars)
  if (compact.length >= 4) {
    const partial = products.find((p) => {
      const pSku = String(p.sku || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      return pSku.length >= 4 && (compact.includes(pSku) || pSku.includes(compact));
    });
    if (partial) return partial;
  }

  return undefined;
}

export const WarehouseBarcodeScannerModal: React.FC<WarehouseBarcodeScannerModalProps> = ({
  isOpen,
  products,
  customBarcodeMap,
  onBindCustomBarcode,
  onProductScanned,
  onClose,
}) => {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isStarting, setIsStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [lastScannedBanner, setLastScannedBanner] = useState<{
    code: string;
    productName: string;
  } | null>(null);
  const [unmatchedCode, setUnmatchedCode] = useState<string>('');
  const [bindSearch, setBindSearch] = useState<string>('');
  const [manualCodeInput, setManualCodeInput] = useState<string>('');

  const handleDecodedText = (decodedText: string) => {
    const clean = String(decodedText || '').trim();
    if (!clean) return;
    const now = Date.now();
    // Prevent duplicate rapid-fire scans of the exact same code within 1.5s
    if (lastScanRef.current.code === clean && now - lastScanRef.current.at < 1500) {
      return;
    }
    lastScanRef.current = { code: clean, at: now };

    const matched = resolveProductByBarcode(clean, products, customBarcodeMap);
    playScanBeep();

    if (matched) {
      setUnmatchedCode('');
      setLastScannedBanner({ code: clean, productName: matched.name });
      onProductScanned(matched, clean);
    } else {
      setLastScannedBanner(null);
      setUnmatchedCode(clean);
      setBindSearch('');
    }
  };

  const handleDecodedRef = useRef(handleDecodedText);
  handleDecodedRef.current = handleDecodedText;

  useEffect(() => {
    if (!isOpen) return;
    let isCancelled = false;

    const startScanner = async () => {
      setIsStarting(true);
      setCameraError('');
      try {
        // Wait for modal DOM node
        await new Promise((r) => window.setTimeout(r, 120));
        if (isCancelled) return;
        const el = document.getElementById(READER_ELEMENT_ID);
        if (!el) return;

        const scanner = new Html5Qrcode(READER_ELEMENT_ID, {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.QR_CODE,
          ],
        });
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode },
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const w = Math.min(Math.floor(viewfinderWidth * 0.82), 320);
              const h = Math.min(Math.floor(viewfinderHeight * 0.45), 160);
              return { width: Math.max(w, 180), height: Math.max(h, 110) };
            },
            aspectRatio: 1.333,
          },
          (decodedText) => {
            handleDecodedRef.current(decodedText);
          },
          () => {
            // Ignore per-frame decode misses
          }
        );
      } catch (err: any) {
        if (!isCancelled) {
          const msg = String(err?.message || err || '');
          if (/permission|notallowed/i.test(msg)) {
            setCameraError('ยังไม่ได้อนุญาตสิทธิ์เข้าถึงกล้อง กรุณากดอนุญาตกล้องในเบราว์เซอร์หรือพิมพ์รหัสบาร์โค้ดด้านล่าง');
          } else if (/notfound|overconstrained|no camera/i.test(msg)) {
            setCameraError('ไม่พบกล้องบนอุปกรณ์นี้ สามารถพิมพ์หรือยิงรหัสบาร์โค้ดในช่องด้านล่างได้');
          } else {
            setCameraError('ไม่สามารถเปิดกล้องสแกนได้ กรุณาตรวจสอบสิทธิ์กล้องหรือพิมพ์รหัสบาร์โค้ดด้านล่าง');
          }
        }
      } finally {
        if (!isCancelled) setIsStarting(false);
      }
    };

    void startScanner();

    return () => {
      isCancelled = true;
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        Promise.resolve()
          .then(() => (instance.isScanning ? instance.stop() : undefined))
          .catch(() => undefined)
          .finally(() => {
            try {
              instance.clear();
            } catch {
              // Ignore clear errors
            }
          });
      }
    };
  }, [isOpen, facingMode]);

  if (!isOpen) return null;

  const filteredBindProducts = products.filter((p) => {
    const q = bindSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.sku || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate">
                สแกนบาร์โค้ดสินค้า
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                ส่องกล้องไปที่บาร์โค้ดบนแพค/ลังสินค้าเพื่อเพิ่มลงตะกร้าทันที
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
              title="สลับกล้องหน้า/หลัง"
            >
              <SwitchCamera className="w-4 h-4" />
              <span className="hidden sm:inline">สลับกล้อง</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              aria-label="ปิดหน้าต่างสแกน"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3 overflow-y-auto">
          {/* Live Camera Viewport */}
          <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-200 min-h-[230px] flex items-center justify-center">
            <div id={READER_ELEMENT_ID} className="w-full" />
            {isStarting && (
              <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2 text-white">
                <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                <span className="text-xs font-medium">กำลังเปิดกล้องสแกนบาร์โค้ด...</span>
              </div>
            )}
            {cameraError && !isStarting && (
              <div className="absolute inset-0 bg-slate-900/95 p-5 flex flex-col items-center justify-center text-center gap-2">
                <Camera className="w-8 h-8 text-slate-400" />
                <p className="text-xs text-slate-200 leading-relaxed max-w-xs">{cameraError}</p>
              </div>
            )}
          </div>

          {/* Success Toast Inside Modal */}
          {lastScannedBanner && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-emerald-900 truncate">
                    เพิ่มลงบิลแล้ว: {lastScannedBanner.productName}
                  </div>
                  <div className="text-[11px] font-mono text-emerald-700">
                    รหัส {lastScannedBanner.code}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                เสร็จสิ้น
              </button>
            </div>
          )}

          {/* Unmatched Barcode Quick-Bind Helper */}
          {unmatchedCode && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-amber-900">
                    ยังไม่พบรหัสบาร์โค้ด <span className="font-mono">{unmatchedCode}</span> ในระบบ
                  </div>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    เลือกสินค้าด้านล่างเพื่อผูกบาร์โค้ดนี้ไว้ครั้งเดียว ครั้งหน้าสแกนจะขึ้นสินค้าให้อัตโนมัติ
                  </p>
                </div>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={bindSearch}
                  onChange={(e) => setBindSearch(e.target.value)}
                  placeholder="ค้นหาชื่อสินค้าเพื่อผูกบาร์โค้ด..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-white border border-amber-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-amber-100 rounded-lg bg-white border border-amber-200">
                {filteredBindProducts.slice(0, 12).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onBindCustomBarcode(unmatchedCode, p.id);
                      onProductScanned(p, unmatchedCode);
                      setLastScannedBanner({ code: unmatchedCode, productName: p.name });
                      setUnmatchedCode('');
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-blue-50 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {p.sku || '-'} · ฿{(Number(p.price) || 0).toLocaleString()}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 shrink-0">
                      <Link2 className="w-3.5 h-3.5" />
                      ผูกสินค้า
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Manual / External Scanner Fallback Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manualCodeInput.trim()) {
                handleDecodedText(manualCodeInput.trim());
                setManualCodeInput('');
              }
            }}
            className="flex items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={manualCodeInput}
              onChange={(e) => setManualCodeInput(e.target.value)}
              placeholder="หรือพิมพ์ / ยิงรหัสบาร์โค้ดด้วยมือ แล้วกดตกลง..."
              className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              ค้นหา
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
