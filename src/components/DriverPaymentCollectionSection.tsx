import React, { useRef } from 'react';
import {
  AlertCircle,
  Banknote,
  Camera,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Landmark,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { getDriveImageDisplayUrl } from '../services/googleDrive';
import type {
  DriverPaymentCollectionDraft,
  SalesOrderPaymentHint,
} from '../services/salesReceivablesService';

const UNPAID_QUICK_REASONS = [
  'เครดิต / วางบิล',
  'ลูกค้าขอโอนภายหลัง',
  'เจ้าของร้านไม่อยู่',
  'รอเซลล์เข้าเก็บเงิน',
];

function resolvePreviewSrc(urlOrDataUrl?: string): string {
  if (!urlOrDataUrl) return '';
  if (urlOrDataUrl.startsWith('data:')) return urlOrDataUrl;
  return getDriveImageDisplayUrl(urlOrDataUrl, 900) || urlOrDataUrl;
}

export interface DriverPaymentCollectionSectionProps {
  hint: SalesOrderPaymentHint;
  draft: DriverPaymentCollectionDraft;
  onChangeDraft: (next: DriverPaymentCollectionDraft) => void;
  onSelectPhotoFile: (file?: File) => void;
  onRemovePhoto: () => void;
  onPreviewPhoto?: (src: string) => void;
  photoUploadState: 'idle' | 'uploading' | 'done' | 'error';
  disabled?: boolean;
}

export const DriverPaymentCollectionSection: React.FC<DriverPaymentCollectionSectionProps> = ({
  hint,
  draft,
  onChangeDraft,
  onSelectPhotoFile,
  onRemovePhoto,
  onPreviewPhoto,
  photoUploadState,
  disabled = false,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  if (!hint.isSalesOrder) return null;

  const channelLabel =
    hint.salesChannel === 'motorcycle' ? 'ออเดอร์เซลล์ Motocycle' : 'ออเดอร์เซลล์ Pre-Order';

  if (hint.isMultiDropNonCollector) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800">การเก็บเงิน · {channelLabel}</span>
          <span className="text-[11px] font-semibold text-slate-500">ไม่ต้องเก็บที่จุดนี้</span>
        </div>
        <p className="text-xs text-slate-600">
          {hint.multiDropCollectorNote || 'ออเดอร์นี้กำหนดเก็บเงินรวมที่จุดอื่นแล้ว'} — สามารถบันทึกจัดส่งได้ทันทีโดยไม่ต้องบันทึกการเก็บเงิน
        </p>
      </div>
    );
  }

  const parsedActual = Number(String(draft.collectedAmountInput || '').replace(/,/g, ''));
  const actualAmount = Number.isFinite(parsedActual) && parsedActual > 0 ? parsedActual : 0;
  const remainingAmount =
    hint.expectedAmount > 0 ? Math.max(Math.round((hint.expectedAmount - actualAmount) * 100) / 100, 0) : 0;
  const isPartial = hint.expectedAmount > 0 && actualAmount > 0 && remainingAmount > 0;
  const previewSrc = resolvePreviewSrc(draft.proofPhotoUrl);

  return (
    <div className="rounded-2xl border border-indigo-200 bg-indigo-50/35 p-3.5 space-y-3.5">
      {/* Header + Expected Amount */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
            <Banknote className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>บันทึกการเก็บเงิน</span>
            <span className="text-slate-400 font-normal">·</span>
            <span className="text-indigo-700 font-semibold">{channelLabel}</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            เดิมในบิลระบุ: <strong className="text-slate-700">{hint.originalPaymentLabel}</strong>
            {hint.salespersonName ? ` · เซลล์ ${hint.salespersonName}` : ''}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
            ยอดตามบิล
          </p>
          <p className="text-base font-extrabold text-slate-900 tabular-nums">
            ฿{hint.expectedAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      {/* Primary Decision: Collected vs Unpaid */}
      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-700 block">
          สถานะการเก็บเงิน <span className="text-rose-500">*</span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChangeDraft({
                ...draft,
                choice: 'collected',
                collectedAmountInput:
                  draft.collectedAmountInput ||
                  (hint.expectedAmount > 0 ? String(hint.expectedAmount) : ''),
              })
            }
            className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
              draft.choice === 'collected'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>เก็บเงินแล้ว</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChangeDraft({
                ...draft,
                choice: 'unpaid',
              })
            }
            className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
              draft.choice === 'unpaid'
                ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>ยังไม่เก็บ (ค้างชำระ)</span>
          </button>
        </div>
        {!draft.choice && (
          <p className="text-[11px] text-rose-600 flex items-center gap-1 font-medium">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>กรุณาเลือกว่าเก็บเงินแล้วหรือยังไม่เก็บก่อนบันทึกส่งงาน</span>
          </p>
        )}
      </div>

      {/* Collected Flow */}
      {draft.choice === 'collected' && (
        <div className="space-y-3 pt-1 border-t border-indigo-200/70">
          {/* Payment Method: Cash vs Transfer */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 block">
              ช่องทางการรับเงิน <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeDraft({ ...draft, method: 'cash' })}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                  draft.method === 'cash'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Banknote className="w-4 h-4 shrink-0" />
                <span>เงินสด</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeDraft({ ...draft, method: 'transfer' })}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
                  draft.method === 'transfer'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                }`}
              >
                <Landmark className="w-4 h-4 shrink-0" />
                <span>โอนเงิน</span>
              </button>
            </div>
          </div>

          {/* Editable Actual Collected Amount */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                ยอดเงินที่รับจริง (บาท) <span className="text-rose-500">*</span>
              </label>
              {hint.expectedAmount > 0 && actualAmount !== hint.expectedAmount && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onChangeDraft({
                      ...draft,
                      collectedAmountInput: String(hint.expectedAmount),
                    })
                  }
                  className="text-[11px] font-bold text-indigo-700 hover:text-indigo-800 underline cursor-pointer"
                >
                  ใส่เต็มยอด ฿{hint.expectedAmount.toLocaleString('th-TH')}
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                ฿
              </span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                disabled={disabled}
                value={draft.collectedAmountInput}
                onChange={(e) =>
                  onChangeDraft({ ...draft, collectedAmountInput: e.target.value })
                }
                placeholder="0.00"
                className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            {isPartial && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 tabular-nums">
                รับชำระบางส่วน · ยอดคงเหลือค้างชำระ{' '}
                <strong>
                  ฿{remainingAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>{' '}
                จะถูกบันทึกเข้าเมนูยอดค้างชำระลูกค้าอัตโนมัติ
              </p>
            )}
            {hint.expectedAmount > 0 && actualAmount > 0 && remainingAmount === 0 && (
              <p className="text-[11px] font-medium text-emerald-700">
                รับชำระครบตามบิลเรียบร้อย
              </p>
            )}
          </div>

          {/* Mandatory 1 Proof Photo */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                รูปหลักฐานการเก็บเงิน (บังคับ 1 รูป) <span className="text-rose-500">*</span>
              </label>
              <span className="text-[11px] text-slate-500">
                {draft.method === 'transfer' ? 'สลิปโอนเงิน' : 'รูปเงินสด / บิลรับเงิน'}
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
              {previewSrc ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => onPreviewPhoto?.(previewSrc)}
                    className="relative aspect-[16/10] w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-50 cursor-pointer block"
                  >
                    <img
                      src={previewSrc}
                      alt="รูปหลักฐานการเก็บเงิน"
                      className="w-full h-full object-cover"
                    />
                    <span
                      className={`absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md text-white text-[10px] font-semibold inline-flex items-center gap-1 ${
                        photoUploadState === 'uploading'
                          ? 'bg-blue-600/90'
                          : !draft.proofPhotoUrl.startsWith('data:') || photoUploadState === 'done'
                          ? 'bg-emerald-600/90'
                          : 'bg-slate-900/75'
                      }`}
                    >
                      {photoUploadState === 'uploading' ? (
                        <>
                          <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          กำลังอัปโหลด
                        </>
                      ) : !draft.proofPhotoUrl.startsWith('data:') || photoUploadState === 'done' ? (
                        'อัปโหลดแล้ว'
                      ) : (
                        'พร้อมส่ง'
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onRemovePhoto}
                    aria-label="ลบรูปหลักฐานการเก็บเงิน"
                    className="absolute top-1.5 right-1.5 w-8 h-8 rounded-lg bg-white/95 border border-rose-200 text-rose-600 hover:bg-rose-50 flex items-center justify-center shadow-xs cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="py-5 px-3 rounded-lg border border-dashed border-rose-300 bg-rose-50/40 flex flex-col items-center justify-center gap-1 text-center">
                  <ImageIcon className="w-6 h-6 text-rose-400" />
                  <p className="text-xs font-semibold text-rose-700">
                    ยังไม่ได้แนบรูปหลักฐานการเก็บเงิน
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {draft.method === 'transfer'
                      ? 'ถ่ายหรือเลือกรูปสลิปการโอนเงินของลูกค้า 1 รูป'
                      : 'ถ่ายรูปเงินสดที่รับหรือบิลเซ็นรับเงิน 1 รูป'}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-4 h-4" />
                  <span>ถ่ายรูปหลักฐาน</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  <span>เลือกจากคลังรูป</span>
                </button>
              </div>

              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  onSelectPhotoFile(f);
                  e.target.value = '';
                }}
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  onSelectPhotoFile(f);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* Optional payment note */}
          <div>
            <input
              type="text"
              disabled={disabled}
              value={draft.note}
              onChange={(e) => onChangeDraft({ ...draft, note: e.target.value })}
              placeholder="หมายเหตุการรับเงิน (ไม่บังคับ เช่น โอนเข้าบัญชีกสิกร / ฝากเงินไว้กับเสมียน)"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      )}

      {/* Unpaid Flow */}
      {draft.choice === 'unpaid' && (
        <div className="space-y-2.5 pt-1 border-t border-indigo-200/70">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 block">
              เหตุผลที่ยังไม่เก็บเงิน
            </label>
            <div className="flex flex-wrap gap-1.5">
              {UNPAID_QUICK_REASONS.map((reason) => {
                const active = draft.unpaidReason === reason;
                return (
                  <button
                    key={reason}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onChangeDraft({
                        ...draft,
                        unpaidReason: active ? '' : reason,
                      })
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                    }`}
                  >
                    {reason}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              disabled={disabled}
              value={draft.unpaidReason}
              onChange={(e) => onChangeDraft({ ...draft, unpaidReason: e.target.value })}
              placeholder="ระบุเหตุผลเพิ่มเติม เช่น ลูกค้านัดโอนเย็นนี้ / วางบิลเครดิต 7 วัน"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 tabular-nums">
            ยอดค้างชำระ{' '}
            <strong>
              ฿{hint.expectedAmount.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </strong>{' '}
            จะถูกบันทึกเข้าเมนู <strong>ยอดค้างชำระลูกค้า</strong> อัตโนมัติหลังกดยืนยันส่งงาน
          </p>
        </div>
      )}
    </div>
  );
};
