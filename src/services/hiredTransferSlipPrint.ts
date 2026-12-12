import { HiredTransferSlip } from '../types';
import { getDriveImageDisplayUrl } from './googleDrive';

export interface PrintTransferSlipsParams {
  slips: HiredTransferSlip[];
  workDateLabel: string; // e.g. "02/12/2569" or "ทุกวันที่"
  categoryLabel?: string; // e.g. "รถเงินสดออนไลน์" | "รถเงินสดงานเซลล์" | "ค่ากระดาษ" | "อื่นๆ"
  preparedBy?: string;
}

const FONT_LINK_TAG =
  '<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@500;600;700&family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet">';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeWorkDateIso(rawDate?: string): string {
  const clean = String(rawDate || '').replace(/^'+/, '').trim();
  if (!clean) return '';

  // Pure YYYY-MM-DD
  const pureIso = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (pureIso) {
    let year = Number(pureIso[1]);
    if (year >= 2400) year -= 543;
    return `${String(year).padStart(4, '0')}-${pureIso[2]}-${pureIso[3]}`;
  }

  // DD/MM/YYYY (with or without trailing time)
  const dmy = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+.*)?$/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year >= 2400) year -= 543;
    return `${String(year).padStart(4, '0')}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  // ISO timestamp or Date string (e.g. from Google Sheets: "2026-12-01T17:00:00.000Z")
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    const y = bkk.getUTCFullYear();
    const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
    const d = String(bkk.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Fallback: take leading YYYY-MM-DD if present
  const prefixIso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (prefixIso) {
    let year = Number(prefixIso[1]);
    if (year >= 2400) year -= 543;
    return `${String(year).padStart(4, '0')}-${prefixIso[2]}-${prefixIso[3]}`;
  }

  return clean;
}

export function formatThaiWorkDate(isoDate?: string): string {
  const normalized = normalizeWorkDateIso(isoDate);
  if (!normalized) return '-';
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return normalized;
  const yearCe = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const yearBe = yearCe < 2400 ? yearCe + 543 : yearCe;
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${yearBe}`;
}

export function resolveSlipImageSrc(slip: HiredTransferSlip): string {
  if (slip.localPreviewUrl) return slip.localPreviewUrl;
  if (slip.fileId) return getDriveImageDisplayUrl(slip.fileId, 1400);
  if (slip.imageUrl) return getDriveImageDisplayUrl(slip.imageUrl, 1400);
  return '';
}

function chunkIntoPages<T>(items: T[], perPage = 4): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += perPage) {
    pages.push(items.slice(i, i + perPage));
  }
  return pages;
}

function buildSlips4UpHtml(params: PrintTransferSlipsParams): string {
  const { slips, workDateLabel, categoryLabel, preparedBy } = params;
  const docTitleText = categoryLabel
    ? `หลักฐานการโอนเงิน — ${categoryLabel}`
    : 'หลักฐานการโอนเงินค่ารถจ้าง';
  const pages = chunkIntoPages(slips, 4);
  const totalPages = Math.max(1, pages.length);
  const printedAt = new Date().toLocaleDateString('th-TH', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const pagesHtml = pages
    .map((pageSlips, pageIdx) => {
      const startIndex = pageIdx * 4;
      const cellsHtml = Array.from({ length: 4 }, (_, slotIdx) => {
        const slip = pageSlips[slotIdx];
        if (!slip) {
          return `<div class="slip-slot slip-slot-empty"></div>`;
        }
        const seq = startIndex + slotIdx + 1;
        const imgSrc = resolveSlipImageSrc(slip);
        const titleText = slip.driverName
          ? `#${seq} · ${slip.driverName}`
          : `สลิปที่ #${seq}`;
        const dateTag = formatThaiWorkDate(slip.workDate);

        return `
          <div class="slip-slot">
            <div class="slip-img-wrap">
              <img
                src="${escapeHtml(imgSrc)}"
                alt="${escapeHtml(titleText)}"
                referrerpolicy="no-referrer"
                loading="eager"
              />
            </div>
            <div class="slip-caption">
              <div class="slip-caption-top">
                <span class="slip-title">${escapeHtml(titleText)}</span>
                <span class="slip-date">${escapeHtml(dateTag)}</span>
              </div>
              ${
                slip.note
                  ? `<div class="slip-note">หมายเหตุ: ${escapeHtml(slip.note)}</div>`
                  : ''
              }
            </div>
          </div>`;
      }).join('');

      return `
        <section class="a4-page${pageIdx === totalPages - 1 ? ' last-page' : ''}">
          <header class="page-header">
            <div>
              <div class="doc-title">${escapeHtml(docTitleText)}</div>
              <div class="doc-sub">
                บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด · วันที่วิ่งงาน: <strong>${escapeHtml(
                  workDateLabel
                )}</strong>
              </div>
            </div>
            <div class="doc-meta">
              <div class="doc-page">หน้า ${pageIdx + 1} / ${totalPages}</div>
              <div>ทั้งหมด ${slips.length.toLocaleString('th-TH')} สลิป · พิมพ์ ${escapeHtml(
        printedAt
      )}${preparedBy ? ` · ${escapeHtml(preparedBy)}` : ''}</div>
            </div>
          </header>
          <div class="slips-grid">
            ${cellsHtml}
          </div>
        </section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitleText)} (${escapeHtml(workDateLabel)})</title>
  ${FONT_LINK_TAG}
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #FFFFFF;
      color: #0F172A;
      font-family: 'Sarabun', 'Prompt', -apple-system, BlinkMacSystemFont, sans-serif;
    }
    .a4-page {
      width: 190mm;
      height: 277mm;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
      overflow: hidden;
    }
    .a4-page.last-page {
      page-break-after: auto;
      break-after: auto;
    }
    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 1.5px solid #0F172A;
      padding-bottom: 3mm;
      margin-bottom: 4mm;
      flex-shrink: 0;
    }
    .doc-title {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 14px;
      font-weight: 700;
      color: #0F172A;
      line-height: 1.25;
    }
    .doc-sub {
      font-size: 11px;
      color: #334155;
      margin-top: 1px;
    }
    .doc-meta {
      text-align: right;
      font-size: 10px;
      color: #475569;
      font-variant-numeric: tabular-nums;
    }
    .doc-page {
      font-family: 'Prompt', 'Sarabun', sans-serif;
      font-size: 11.5px;
      font-weight: 700;
      color: #0F172A;
    }
    .slips-grid {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      grid-template-rows: repeat(2, 1fr);
      gap: 4.5mm;
    }
    .slip-slot {
      border: 1px solid #CBD5E1;
      border-radius: 6px;
      padding: 2.5mm;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
      background: #FFFFFF;
    }
    .slip-slot-empty {
      border-color: transparent;
      background: transparent;
    }
    .slip-img-wrap {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #F8FAFC;
      border-radius: 4px;
      overflow: hidden;
      padding: 1.5mm;
    }
    .slip-img-wrap img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .slip-caption {
      margin-top: 2mm;
      padding-top: 1.8mm;
      border-top: 1px solid #E2E8F0;
      flex-shrink: 0;
    }
    .slip-caption-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 6px;
    }
    .slip-title {
      font-size: 11px;
      font-weight: 700;
      color: #0F172A;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .slip-date {
      font-size: 10px;
      color: #64748B;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }
    .slip-note {
      font-size: 10px;
      color: #475569;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  </style>
</head>
<body>
  ${pagesHtml}
</body>
</html>`;
}

async function waitForDocImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          window.setTimeout(done, 6000);
        })
    )
  );
}

/**
 * Prints all provided transfer slips in exact 4-per-A4-portrait-page (2x2) layout
 * using a hidden iframe so only the slip sheets print (safe inside sandboxed iframes).
 */
export async function printHiredTransferSlips4Up(
  params: PrintTransferSlipsParams
): Promise<void> {
  if (!params.slips || params.slips.length === 0) {
    throw new Error('ไม่มีรูปสลิปสำหรับสั่งพิมพ์');
  }

  const fullHtml = buildSlips4UpHtml(params);

  return new Promise((resolve, reject) => {
    const existing = document.getElementById('iora-transfer-slips-print-iframe');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = 'iora-transfer-slips-print-iframe';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      reject(new Error('ไม่สามารถเปิดหน้าต่างสำหรับสั่งพิมพ์ได้'));
      return;
    }

    doc.open();
    doc.write(fullHtml);
    doc.close();

    const triggerPrint = () => {
      try {
        const handleAfterPrint = () => {
          win.removeEventListener('afterprint', handleAfterPrint);
          window.setTimeout(cleanup, 300);
        };
        win.addEventListener('afterprint', handleAfterPrint);
        window.setTimeout(cleanup, 60000);

        win.focus();
        win.print();
        resolve();
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    const fontWait = doc.fonts?.ready
      ? Promise.race([
          doc.fonts.ready,
          new Promise<void>((r) => window.setTimeout(r, 1500)),
        ])
      : Promise.resolve();

    void Promise.all([fontWait, waitForDocImages(doc)]).then(() => {
      window.setTimeout(triggerPrint, 180);
    });
  });
}
