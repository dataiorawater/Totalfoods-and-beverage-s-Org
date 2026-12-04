import React, { useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  FileText,
  Mail,
  MapPin,
  Package,
  Phone,
  Receipt,
  Upload,
  User,
  X,
  AlertCircle,
  CreditCard,
  StickyNote,
} from 'lucide-react';
import { OnlineGroupedOrder } from '../utils/onlineOrderCsv';
import {
  ShopeeTaxInvoiceRecord,
  formatShopeeTaxInvoiceCopyAll,
  formatThaiTaxIdReadable,
  getShopeeTaxBranchDisplay,
  getShopeeTaxTypeLabelThai,
} from '../utils/shopeeTaxInvoice';

interface ShopeeTaxInvoiceModalProps {
  order: OnlineGroupedOrder;
  taxRecord: ShopeeTaxInvoiceRecord | null;
  onClose: () => void;
  onTriggerUploadShopee: () => void;
}

const formatBaht = (amount: number): string =>
  amount.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const ShopeeTaxInvoiceModal: React.FC<ShopeeTaxInvoiceModalProps> = ({
  order,
  taxRecord,
  onClose,
  onTriggerUploadShopee,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, value: string) => {
    const text = String(value || '').trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const CopyBtn: React.FC<{ copyKey: string; value: string; label?: string }> = ({
    copyKey,
    value,
    label,
  }) => {
    if (!value || value === '-') return null;
    const isCopied = copiedKey === copyKey;
    return (
      <button
        type="button"
        onClick={() => void handleCopy(copyKey, value)}
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer shrink-0 ${
          isCopied
            ? 'bg-emerald-100 text-emerald-700'
            : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-[#1D4ED8]'
        }`}
        title={label ? `คัดลอก${label}` : 'คัดลอก'}
      >
        {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
        <span>{isCopied ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
      </button>
    );
  };

  const isCompany = String(taxRecord?.taxType || '').toLowerCase() === 'company';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="w-8 h-8 rounded-xl bg-[#1D4ED8] text-white flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-slate-900">ข้อมูลออกใบกำกับภาษี</h3>
              {taxRecord ? (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold ${
                    isCompany
                      ? 'bg-blue-100 text-[#1D4ED8]'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {isCompany ? <Building2 className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
                  <span>{getShopeeTaxTypeLabelThai(taxRecord.taxType)}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-amber-100 text-amber-800">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>รอไฟล์ Shopee</span>
                </span>
              )}
              {taxRecord?.sellerNote && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-mono font-bold bg-slate-200/80 text-slate-800">
                  อ้างอิง: {taxRecord.sellerNote}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap text-xs text-slate-600">
              <span>
                หมายเลขคำสั่งซื้อ:{' '}
                <strong className="font-mono text-slate-900">{order.orderNumber}</strong>
              </span>
              <span>· แพลตฟอร์ม: {order.platform}</span>
              {taxRecord?.orderDate && (
                <span className="font-mono text-slate-500">· สั่ง {taxRecord.orderDate}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {taxRecord && (
              <button
                type="button"
                onClick={() => void handleCopy('copy_all', formatShopeeTaxInvoiceCopyAll(taxRecord))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  copiedKey === 'copy_all'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#1D4ED8] hover:bg-blue-700 text-white'
                }`}
              >
                {copiedKey === 'copy_all' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'copy_all' ? 'คัดลอกทั้งหมดแล้ว' : 'คัดลอกทั้งหมด'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
              aria-label="ปิดหน้าต่างข้อมูลใบกำกับภาษี"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {!taxRecord ? (
            /* Case B: Detected from BigSeller note only, no Shopee file matched yet */
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5 text-xs text-amber-900">
                  <div className="font-bold text-sm">
                    ตรวจพบคำขอใบกำกับภาษีจากหมายเหตุ แต่ยังไม่มีข้อมูลเต็มจากไฟล์ Shopee
                  </div>
                  <p className="leading-relaxed text-amber-800">
                    อัปโหลดไฟล์คำสั่งซื้อจาก Shopee Seller Centre (.csv หรือ .xlsx) เพื่อให้ระบบจับคู่เลขที่ผู้เสียภาษี
                    สาขา และที่อยู่ออกใบกำกับภาษีให้อัตโนมัติตามหมายเลขคำสั่งซื้อ{' '}
                    <strong className="font-mono">{order.orderNumber}</strong>
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onTriggerUploadShopee();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>อัปโหลดไฟล์ใบกำกับภาษี Shopee ตอนนี้</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
                <div className="p-3.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">ผู้รับ / เบอร์โทร (จาก BigSeller)</div>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {order.recipientName || '-'} · <span className="font-mono">{order.phone || '-'}</span>
                    </div>
                  </div>
                  <CopyBtn copyKey="bs_recipient" value={`${order.recipientName} ${order.phone}`} label="ผู้รับ" />
                </div>
                <div className="p-3.5 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">ที่อยู่จัดส่ง (จาก BigSeller)</div>
                    <div className="text-slate-800 mt-0.5 leading-relaxed">{order.address || '-'}</div>
                  </div>
                  <CopyBtn copyKey="bs_addr" value={order.address} label="ที่อยู่" />
                </div>
                {(order.buyerNote || order.sellerNote) && (
                  <div className="p-3.5 flex items-start justify-between gap-3 bg-amber-50/40">
                    <div>
                      <div className="text-[11px] font-semibold text-amber-800">หมายเหตุที่พบในคำสั่งซื้อ</div>
                      <div className="text-slate-900 mt-0.5 leading-relaxed">
                        {[order.buyerNote, order.sellerNote].filter(Boolean).join(' / ')}
                      </div>
                    </div>
                    <CopyBtn
                      copyKey="bs_note"
                      value={[order.buyerNote, order.sellerNote].filter(Boolean).join(' / ')}
                      label="หมายเหตุ"
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Case A: Full Shopee Tax Invoice Record matched */
            <>
              {/* Core Tax Invoice Card */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-blue-50/70 border-b border-blue-100 flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#1D4ED8] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    <span>ข้อมูลผู้เสียภาษีสำหรับออกใบกำกับภาษีเต็มรูป</span>
                  </div>
                  {taxRecord.orderStatus && (
                    <span className="text-[11px] font-semibold text-slate-600">
                      สถานะ Shopee: {taxRecord.orderStatus}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {/* Invoice Name */}
                  <div className="p-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-500">
                        ชื่อผู้ซื้อ / ชื่อบริษัท (สำหรับหน้าใบกำกับภาษี)
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5 break-words">
                        {taxRecord.invoiceName || '-'}
                      </div>
                    </div>
                    <CopyBtn copyKey="invoiceName" value={taxRecord.invoiceName} label="ชื่อ/บริษัท" />
                  </div>

                  {/* Tax ID + Branch */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
                    <div className="p-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500">
                          เลขประจำตัวผู้เสียภาษี (13 หลัก)
                        </div>
                        <div className="text-sm font-mono font-extrabold text-[#1D4ED8] mt-0.5 tracking-wide">
                          {taxRecord.taxId ? formatThaiTaxIdReadable(taxRecord.taxId) : '-'}
                        </div>
                        {taxRecord.taxId && (
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            เลขติดกัน: {taxRecord.taxId}
                          </div>
                        )}
                      </div>
                      <CopyBtn copyKey="taxId" value={taxRecord.taxId} label="เลขผู้เสียภาษี" />
                    </div>

                    <div className="p-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500">สาขา / รหัสสาขา</div>
                        <div className="text-sm font-bold text-slate-900 mt-0.5">
                          {getShopeeTaxBranchDisplay(taxRecord)}
                        </div>
                        {taxRecord.branchCode && (
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            รหัสสาขา: {taxRecord.branchCode}
                          </div>
                        )}
                      </div>
                      <CopyBtn
                        copyKey="branch"
                        value={taxRecord.branchCode || getShopeeTaxBranchDisplay(taxRecord)}
                        label="สาขา"
                      />
                    </div>
                  </div>

                  {/* Full Tax Address + Structured Breakdown */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-blue-600" />
                          <span>ที่อยู่สำหรับออกใบกำกับภาษีแบบเต็มรูป</span>
                        </div>
                        <div className="text-xs sm:text-sm font-medium text-slate-900 mt-1 leading-relaxed break-words">
                          {taxRecord.fullTaxAddress || '-'}
                        </div>
                      </div>
                      <CopyBtn copyKey="fullTaxAddress" value={taxRecord.fullTaxAddress} label="ที่อยู่ใบกำกับภาษี" />
                    </div>

                    {(taxRecord.addressDetail ||
                      taxRecord.subDistrict ||
                      taxRecord.district ||
                      taxRecord.province ||
                      taxRecord.postalCode) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-[11px]">
                        <div className="bg-slate-50 rounded-lg px-2.5 py-1.5">
                          <div className="text-slate-400">แขวง/ตำบล</div>
                          <div className="font-semibold text-slate-800">{taxRecord.subDistrict || '-'}</div>
                        </div>
                        <div className="bg-slate-50 rounded-lg px-2.5 py-1.5">
                          <div className="text-slate-400">เขต/อำเภอ</div>
                          <div className="font-semibold text-slate-800">{taxRecord.district || '-'}</div>
                        </div>
                        <div className="bg-slate-50 rounded-lg px-2.5 py-1.5">
                          <div className="text-slate-400">จังหวัด</div>
                          <div className="font-semibold text-slate-800">{taxRecord.province || '-'}</div>
                        </div>
                        <div className="bg-slate-50 rounded-lg px-2.5 py-1.5">
                          <div className="text-slate-400">รหัสไปรษณีย์</div>
                          <div className="font-mono font-bold text-slate-900">{taxRecord.postalCode || '-'}</div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Contact: Phone & Email */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
                    <div className="p-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-blue-600" />
                          <span>เบอร์โทรศัพท์สำหรับออกใบกำกับภาษี</span>
                        </div>
                        {taxRecord.taxPhone ? (
                          <div className="text-xs font-mono font-bold text-slate-900 mt-0.5">
                            {taxRecord.taxPhone}
                          </div>
                        ) : taxRecord.recipientPhone ? (
                          <div className="mt-0.5">
                            <span className="text-xs font-mono font-semibold text-slate-800">
                              {taxRecord.recipientPhone}
                            </span>
                            <span className="ml-1.5 text-[10px] font-medium text-slate-500">
                              (เบอร์ผู้รับสินค้า · ไม่ได้กรอกเบอร์ภาษี)
                            </span>
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 mt-0.5">-</div>
                        )}
                      </div>
                      <CopyBtn
                        copyKey="phone"
                        value={taxRecord.taxPhone || taxRecord.recipientPhone}
                        label="เบอร์โทร"
                      />
                    </div>

                    <div className="p-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                          <Mail className="w-3 h-3 text-blue-600" />
                          <span>อีเมลสำหรับรับใบกำกับภาษี</span>
                        </div>
                        <div className="text-xs font-mono font-semibold text-slate-900 mt-0.5 break-all">
                          {taxRecord.email || '-'}
                        </div>
                      </div>
                      <CopyBtn copyKey="email" value={taxRecord.email} label="อีเมล" />
                    </div>
                  </div>

                  {/* Notes (Seller Note / Buyer Note) */}
                  {(taxRecord.sellerNote || taxRecord.buyerNote || order.buyerNote || order.sellerNote) && (
                    <div className="p-3.5 bg-amber-50/50 space-y-1.5">
                      <div className="text-[11px] font-semibold text-amber-800 flex items-center gap-1">
                        <StickyNote className="w-3 h-3" />
                        <span>หมายเหตุ &amp; เลขอ้างอิงเอกสาร</span>
                      </div>
                      {taxRecord.sellerNote && (
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs text-slate-800">
                            <span className="font-semibold text-slate-600">บันทึกผู้ขาย (Shopee): </span>
                            <span className="font-mono font-bold text-slate-900">{taxRecord.sellerNote}</span>
                          </div>
                          <CopyBtn copyKey="sellerNote" value={taxRecord.sellerNote} label="บันทึกผู้ขาย" />
                        </div>
                      )}
                      {taxRecord.buyerNote && (
                        <div className="text-xs text-slate-800 leading-relaxed">
                          <span className="font-semibold text-slate-600">หมายเหตุจากผู้ซื้อ (Shopee): </span>
                          <span>{taxRecord.buyerNote}</span>
                        </div>
                      )}
                      {(order.buyerNote || order.sellerNote) &&
                        order.buyerNote !== taxRecord.buyerNote &&
                        order.sellerNote !== taxRecord.sellerNote && (
                          <div className="text-xs text-slate-700 leading-relaxed">
                            <span className="font-semibold text-slate-500">หมายเหตุใน BigSeller: </span>
                            <span>{[order.buyerNote, order.sellerNote].filter(Boolean).join(' / ')}</span>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              </div>

              {/* Order Items & Payment Summary from Shopee */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-blue-600" />
                    <span>รายการสินค้า &amp; ยอดชำระจาก Shopee</span>
                  </div>
                  {taxRecord.paymentMethod && (
                    <div className="text-[11px] text-slate-600 flex items-center gap-1">
                      <CreditCard className="w-3 h-3 text-slate-400" />
                      <span>{taxRecord.paymentMethod}</span>
                    </div>
                  )}
                </div>

                {taxRecord.items.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 bg-slate-50/50">
                          <th className="py-2 pl-4 pr-2">SKU</th>
                          <th className="py-2 px-2">ชื่อสินค้า / ตัวเลือก</th>
                          <th className="py-2 px-2 text-right whitespace-nowrap">จำนวน</th>
                          <th className="py-2 px-2 text-right whitespace-nowrap">ราคา/หน่วย</th>
                          <th className="py-2 pl-2 pr-4 text-right whitespace-nowrap">ราคาขายสุทธิ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {taxRecord.items.map((it, idx) => (
                          <tr key={`${it.sku}-${idx}`} className="align-top">
                            <td className="py-2 pl-4 pr-2 font-mono text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                              {it.sku || '-'}
                            </td>
                            <td className="py-2 px-2 text-slate-800">
                              <div className="font-medium leading-snug">{it.productName || '-'}</div>
                              {it.variation && (
                                <div className="text-[11px] text-slate-500 mt-0.5">{it.variation}</div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                              {it.quantity}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                              {formatBaht(it.unitPrice)}
                            </td>
                            <td className="py-2 pl-2 pr-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                              {formatBaht(it.netPrice)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="p-3.5 text-xs text-slate-500">
                    {order.items.map((it, idx) => (
                      <div key={idx}>
                        <span className="font-mono font-semibold mr-1">[{it.sku}]</span>
                        {it.productName} ×{it.quantity} ชุด ({it.totalPacks} แพค)
                      </div>
                    ))}
                  </div>
                )}

                {/* Financial Totals Strip */}
                <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">ค่าสินค้าที่ผู้ซื้อชำระ</div>
                    <div className="font-mono font-bold text-slate-800 mt-0.5">
                      ฿{formatBaht(taxRecord.buyerPaidProductAmount)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">ค่าจัดส่งที่ผู้ซื้อชำระ</div>
                    <div className="font-mono font-bold text-slate-800 mt-0.5">
                      ฿{formatBaht(taxRecord.buyerPaidShipping)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">ส่วนลด / โค้ดรวม</div>
                    <div className="font-mono font-semibold text-amber-700 mt-0.5">
                      ฿
                      {formatBaht(
                        taxRecord.shopeeDiscount +
                          taxRecord.sellerVoucher +
                          taxRecord.shopeeVoucher +
                          taxRecord.coinsDiscount
                      )}
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-[11px] font-semibold text-slate-600">จำนวนเงินทั้งหมด</div>
                    <div className="text-sm font-mono font-extrabold text-[#1D4ED8] mt-0.5">
                      ฿{formatBaht(taxRecord.grandTotalAmount || taxRecord.buyerPaidProductAmount)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer metadata */}
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-400 pt-1">
                <span>
                  แหล่งข้อมูล: {taxRecord.sourceFileName || 'OnlineTaxInvoices (Google Sheets)'}
                  {taxRecord.buyerUsername ? ` · ผู้ซื้อ Shopee: ${taxRecord.buyerUsername}` : ''}
                </span>
                {taxRecord.paidTime && <span className="font-mono">ชำระเมื่อ {taxRecord.paidTime}</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
