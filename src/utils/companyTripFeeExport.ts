import * as XLSX from 'xlsx';
import type {
  CompanyTripFeeConfig,
  CompanyTripJobFilter,
  DailyFuelPriceRecord,
} from '../types';
import {
  CompanyTripLedgerResult,
  formatDateDDMMYYYY,
  formatThaiInt,
  formatThaiNumeric,
  round2,
} from './companyTripFeeCalculator';

export interface CompanyTripExportMeta {
  periodLabel: string; // e.g. 'วิคที่ 1 วันที่ 26/11/2026 - 10/12/2026'
  startDate: string;
  endDate: string;
  jobFilter: CompanyTripJobFilter;
  travelerTitle: string; // e.g. 'สุรเชษฐ์' หรือ 'พนักงานขับรถทุกคน'
  workingDays: number;
  isWeek2?: boolean;
  phoneAllowance?: number;
  diligenceBonus?: number;
  extraFooterNote?: string;
}

function getJobFilterThaiLabel(jobFilter: CompanyTripJobFilter): string {
  if (jobFilter === 'online') return 'งานออนไลน์';
  if (jobFilter === 'sales') return 'งานเซลล์';
  return 'งานออนไลน์ และ งานเซลล์';
}

function formatDayOffSummaryText(
  dayOffNotes: Array<{ date: string; personName: string; reason: string }>,
  extraNote?: string
): string {
  const parts: string[] = [];
  if (dayOffNotes.length > 0) {
    const items = dayOffNotes.map(
      (n) => `วันที่ ${formatDateDDMMYYYY(n.date)} ${n.reason || 'วันหยุด'}`
    );
    parts.push(items.join(' , '));
  }
  if (extraNote && extraNote.trim()) {
    parts.push(extraNote.trim());
  }
  return parts.length > 0 ? `หมายเหตุ ${parts.join(' | ')}` : 'หมายเหตุ -';
}

function sanitizeFileSegment(raw: string): string {
  return String(raw || 'ALL')
    .trim()
    .replace(/[^\wก-๙-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'ALL';
}

// ============================================================================
// 1. Excel Export (.xlsx) — Exact 28-column Company Format + Bottom Summary
// ============================================================================

export function exportCompanyTripFeesToExcel(
  ledger: CompanyTripLedgerResult,
  config: CompanyTripFeeConfig,
  fuelPrices: DailyFuelPriceRecord[],
  meta: CompanyTripExportMeta
): void {
  const wb = XLSX.utils.book_new();
  const kmPerL = config.fuelConsumptionKmPerLiter;
  const jobLabel = getJobFilterThaiLabel(meta.jobFilter);

  const headers = [
    'ลำดับ',
    'วันที่',
    'ผู้เดินทาง',
    'รอบ',
    'ทะเบียนรถ',
    'สถานที่',
    'หมายเหตุ',
    'จำนวนจุด',
    'ไมล์ไป',
    'ไมล์กลับ',
    'ระยะทาง',
    `ค่าน้ำมัน (${kmPerL}กม./ลิตร)`,
    'ค่าทางด่วน',
    'ค่าจอดรถ',
    'ค่าแรง คนขับ',
    'ค่าแรง เด็กรถ',
    'ต้นทุนรถ',
    'รวม',
    'ยอดรับ',
    'ยอดส่ง',
    '% จัดส่ง',
    'ตัวคูณ',
    'เบี้ยเลี้ยง',
    'Incentive',
    'ปิด 100%',
    'รวม (ค่าตอบแทน)',
    'รวมค่าใช้จ่าย',
    'เฉลี่ย/แพค',
  ];

  const aoa: Array<Array<string | number>> = [
    ['TOTAL FOODS & BEVERAGE CO., LTD.'],
    ['บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด'],
    [
      '1129/1 Moo 3 Soi Tanpuying, Teparak Road, Ampur Muang, Samutprakarn 10270, (Thailand) | โทร. (662)-059-7599',
    ],
    [],
    [meta.periodLabel || `วันที่ ${formatDateDDMMYYYY(meta.startDate)} - ${formatDateDDMMYYYY(meta.endDate)}`],
    [`ประเภทงาน: ${jobLabel}`, '', `ผู้เดินทาง: ${meta.travelerTitle}`],
    [],
    headers,
  ];

  for (const r of ledger.rows) {
    if (r.isDayOff) {
      aoa.push([
        r.rowIndex,
        formatDateDDMMYYYY(r.tripDate),
        r.travelerName,
        '',
        r.vehiclePlate,
        r.location || 'วันหยุด / ไม่ได้ออกวิ่งงาน',
        `[วันหยุด] ${r.dayOffReason || r.note || 'หยุดงาน'}`,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
      ]);
      continue;
    }

    aoa.push([
      r.rowIndex,
      formatDateDDMMYYYY(r.tripDate),
      r.travelerName,
      r.rounds,
      r.vehiclePlate,
      r.location,
      r.note,
      r.stopCount,
      r.startMileage ?? '',
      r.endMileage ?? '',
      r.distanceKm,
      r.fuelCost,
      r.tollFee > 0 ? r.tollFee : '',
      r.parkingFee > 0 ? r.parkingFee : '',
      r.driverWage,
      r.helperWage > 0 ? r.helperWage : '',
      r.vehicleCost,
      r.subtotalVehicleCost,
      r.acceptedPacks,
      r.deliveredPacks,
      `${r.deliveryPercent}%`,
      r.multiplier !== null ? r.multiplier : '',
      r.allowanceFee > 0 ? r.allowanceFee : '',
      r.incentiveAmount > 0 ? r.incentiveAmount : '',
      r.closing100Bonus > 0 ? r.closing100Bonus : '',
      r.subtotalReward > 0 ? r.subtotalReward : '',
      r.grandTotalExpense,
      r.avgCostPerPack,
    ]);
  }

  // Totals row
  aoa.push([
    '',
    '',
    '',
    '',
    '',
    'รวมทั้งหมด',
    '',
    ledger.totals.totalStops,
    '',
    '',
    ledger.totals.totalDistanceKm,
    ledger.totals.totalFuelCost,
    ledger.totals.totalTollFee > 0 ? ledger.totals.totalTollFee : '',
    ledger.totals.totalParkingFee > 0 ? ledger.totals.totalParkingFee : '',
    ledger.totals.totalDriverWage,
    ledger.totals.totalHelperWage > 0 ? ledger.totals.totalHelperWage : '',
    ledger.totals.totalVehicleCost,
    ledger.totals.totalSubtotalVehicleCost,
    ledger.totals.totalAcceptedPacks,
    ledger.totals.totalDeliveredPacks,
    '',
    '',
    ledger.totals.totalAllowanceFee > 0 ? ledger.totals.totalAllowanceFee : '',
    ledger.totals.totalIncentive > 0 ? ledger.totals.totalIncentive : '',
    ledger.totals.totalClosing100 > 0 ? ledger.totals.totalClosing100 : '',
    ledger.totals.totalSubtotalReward > 0 ? ledger.totals.totalSubtotalReward : '',
    ledger.totals.totalGrandExpense,
    '',
  ]);

  // Averages row
  aoa.push([
    '',
    '',
    '',
    '',
    '',
    'ค่าเฉลี่ยรวม',
    '',
    '',
    '',
    '',
    ledger.averages.avgDistanceKm,
    ledger.averages.avgFuelCost,
    ledger.averages.avgTollFee > 0 ? ledger.averages.avgTollFee : '',
    ledger.averages.avgParkingFee > 0 ? ledger.averages.avgParkingFee : '',
    ledger.averages.avgDriverWage,
    ledger.averages.avgHelperWage > 0 ? ledger.averages.avgHelperWage : '',
    ledger.averages.avgVehicleCost,
    ledger.averages.avgSubtotalVehicleCost,
    ledger.averages.avgAcceptedPacks,
    ledger.averages.avgDeliveredPacks,
    `${ledger.averages.avgDeliveryPercent}%`,
    ledger.averages.avgMultiplier !== null ? ledger.averages.avgMultiplier : '',
    ledger.averages.avgAllowanceFee > 0 ? ledger.averages.avgAllowanceFee : '',
    ledger.averages.avgIncentive > 0 ? ledger.averages.avgIncentive : '',
    ledger.averages.avgClosing100 > 0 ? ledger.averages.avgClosing100 : '',
    ledger.averages.avgSubtotalReward > 0 ? ledger.averages.avgSubtotalReward : '',
    ledger.averages.avgGrandExpense,
    ledger.averages.avgCostPerPack,
  ]);

  // Blank spacer + Bottom summary block matching Image 1
  const footerNoteText = formatDayOffSummaryText(
    ledger.summary.dayOffNotes,
    meta.extraFooterNote
  );
  const phoneAllowanceVal = meta.isWeek2 ? round2(meta.phoneAllowance ?? 0) : 0;
  const diligenceBonusVal = meta.isWeek2 ? round2(meta.diligenceBonus ?? 0) : 0;
  const summaryGrandTotal = round2(
    ledger.summary.totalRewardPayable + phoneAllowanceVal + diligenceBonusVal
  );

  aoa.push([]);
  aoa.push([]);
  aoa.push(['', 'สรุปค่าใช้จ่ายเดินทาง และวันทำงาน', '', '', '', footerNoteText]);
  aoa.push(['', 'จำนวนวันทำงาน', meta.workingDays, 'วัน']);
  aoa.push(['', 'เที่ยววิ่งทั้งหมด', ledger.summary.totalTrips, 'เที่ยว']);
  aoa.push(['', 'เฉลี่ยวิ่ง / เที่ยว', ledger.summary.avgRoundsPerTrip, 'รอบ']);
  aoa.push(['', 'ค่าเบี้ยเลี้ยง', ledger.summary.totalRewardPayable, 'บาท']);
  if (meta.isWeek2) {
    aoa.push(['', 'ค่าโทรศัพท์', phoneAllowanceVal, 'บาท']);
    aoa.push([
      '',
      ledger.totals.dayOffCount > 0 ? 'เบี้ยขยัน (มีวันลา/หยุด)' : 'เบี้ยขยัน',
      diligenceBonusVal,
      'บาท',
    ]);
  }
  aoa.push(['', 'รวม', summaryGrandTotal, 'บาท']);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 16 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 10 } },
  ];

  ws['!cols'] = [
    { wch: 6 },  // 1 ลำดับ
    { wch: 12 }, // 2 วันที่
    { wch: 16 }, // 3 ผู้เดินทาง
    { wch: 6 },  // 4 รอบ
    { wch: 13 }, // 5 ทะเบียนรถ
    { wch: 36 }, // 6 สถานที่
    { wch: 18 }, // 7 หมายเหตุ
    { wch: 9 },  // 8 จำนวนจุด
    { wch: 11 }, // 9 ไมล์ไป
    { wch: 11 }, // 10 ไมล์กลับ
    { wch: 9 },  // 11 ระยะทาง
    { wch: 15 }, // 12 ค่าน้ำมัน
    { wch: 11 }, // 13 ค่าทางด่วน
    { wch: 10 }, // 14 ค่าจอดรถ
    { wch: 12 }, // 15 ค่าแรงคนขับ
    { wch: 12 }, // 16 ค่าแรงเด็กรถ
    { wch: 11 }, // 17 ต้นทุนรถ
    { wch: 12 }, // 18 รวม
    { wch: 9 },  // 19 ยอดรับ
    { wch: 9 },  // 20 ยอดส่ง
    { wch: 9 },  // 21 % จัดส่ง
    { wch: 8 },  // 22 ตัวคูณ
    { wch: 11 }, // 23 เบี้ยเลี้ยง
    { wch: 11 }, // 24 Incentive
    { wch: 10 }, // 25 ปิด 100%
    { wch: 13 }, // 26 รวมค่าตอบแทน
    { wch: 13 }, // 27 รวมค่าใช้จ่าย
    { wch: 11 }, // 28 เฉลี่ย/แพค
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'ค่าเที่ยวรถบริษัท');

  // Sheet 2: Calculation Criteria & Daily Fuel Prices
  const criteriaAoa: Array<Array<string | number>> = [
    ['เกณฑ์การคำนวณค่าเที่ยวรถบริษัท (ตั้งค่าปัจจุบัน)'],
    [],
    ['รายการเกณฑ์', 'ค่าที่ตั้งไว้', 'หน่วย'],
    ['ค่าแรงคนขับ', config.driverDailyWage, 'บาท/วัน'],
    ['ค่าแรงเด็กรถ', config.helperDailyWage, 'บาท/วัน'],
    ['ต้นทุนรถ', config.vehicleDailyCost, 'บาท/วัน'],
    ['อัตราสิ้นเปลือง', config.fuelConsumptionKmPerLiter, 'กม./ลิตร'],
    ['ราคาน้ำมันสำรองเริ่มต้น', config.fallbackFuelPrice, 'บาท/ลิตร'],
    ['ขั้นต่ำยอดส่งรับ Incentive (วิ่งคนเดียว)', config.soloMinPacksForIncentive, 'แพ็ค'],
    ['ตัวคูณ Incentive (วิ่งคนเดียว)', config.soloDriverMultiplier, 'บาท/แพ็ค'],
    ['ขั้นต่ำยอดส่งรับ Incentive (มีเด็กรถ)', config.withHelperMinPacksForIncentive, 'แพ็ค'],
    ['ตัวคูณคนขับ (มีเด็กรถ)', config.withHelperDriverMultiplier, 'บาท/แพ็ค'],
    ['ขั้นต่ำยอดส่งรับ Incentive (ฝั่งเด็กรถ)', config.helperMinPacksForIncentive, 'แพ็ค'],
    ['ตัวคูณฝั่งเด็กรถ', config.helperMultiplier, 'บาท/แพ็ค'],
    ['ขั้นต่ำยอดส่งรับค่าปิด 100%', config.minPacksForClosing100, 'แพ็ค'],
    ['ค่าโทรศัพท์ (วิคที่ 2)', config.phoneAllowance, 'บาท'],
    ['เบี้ยขยัน (วิคที่ 2 - ไม่มีวันลา/หยุด)', config.diligenceBonus, 'บาท'],
    [],
    ['เกณฑ์เบี้ยเลี้ยงงานเซลล์ Pre-Order (บวกสะสมตามจำนวนเที่ยว/วัน)'],
    ['ระดับเที่ยว', 'ฝั่งคนขับ (บาท/เที่ยว)', 'ฝั่งเด็กติดรถ (บาท/เที่ยว)'],
    ['เที่ยวที่ 1', config.preOrderDriverAllowance.trip1, config.preOrderHelperAllowance.trip1],
    ['เที่ยวที่ 2', config.preOrderDriverAllowance.trip2, config.preOrderHelperAllowance.trip2],
    ['เที่ยวที่ 3', config.preOrderDriverAllowance.trip3, config.preOrderHelperAllowance.trip3],
    ['เที่ยวที่ 4 ขึ้นไป', config.preOrderDriverAllowance.trip4Plus, config.preOrderHelperAllowance.trip4Plus],
    [],
    ['ตารางขั้นบันไดค่าปิด 100%'],
    ['จำนวนแพ็คขั้นต่ำ', 'ค่าปิด 100% (บาท)', 'หมายเหตุ'],
    ...config.closing100Tiers.map((t) => [t.minPacks, t.bonus, t.note || '']),
    [],
    ['ประวัติราคาน้ำมันดีเซล ปตท. รายวัน'],
    ['วันที่', 'ชนิดน้ำมัน', 'ราคา (บาท/ลิตร)', 'แหล่งที่มา'],
    ...fuelPrices.slice(0, 90).map((f) => [
      formatDateDDMMYYYY(f.priceDate),
      f.fuelType,
      f.pricePerLiter,
      f.isManualOverride ? `${f.source} (แก้ไขเอง)` : f.source,
    ]),
  ];

  const wsCriteria = XLSX.utils.aoa_to_sheet(criteriaAoa);
  wsCriteria['!cols'] = [{ wch: 38 }, { wch: 22 }, { wch: 20 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, wsCriteria, 'เกณฑ์และราคาน้ำมัน');

  const safeScope = sanitizeFileSegment(meta.travelerTitle);
  const fileName = `ค่าเที่ยวรถบริษัท_${safeScope}_${meta.startDate}_ถึง_${meta.endDate}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

// ============================================================================
// 2. Print Report (A4 Landscape) — Safe hidden iframe DOM + window.print()
// ============================================================================

function createDocEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  styles: Partial<CSSStyleDeclaration>,
  children?: string | HTMLElement[]
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  Object.assign(el.style, styles);
  if (typeof children === 'string') {
    el.textContent = children;
  } else if (Array.isArray(children)) {
    children.forEach((c) => el.appendChild(c));
  }
  return el;
}

export function printCompanyTripFees(
  ledger: CompanyTripLedgerResult,
  config: CompanyTripFeeConfig,
  meta: CompanyTripExportMeta
): void {
  const kmPerL = config.fuelConsumptionKmPerLiter;
  const jobLabel = getJobFilterThaiLabel(meta.jobFilter);

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '0',
    height: '0',
    border: '0',
    visibility: 'hidden',
  });
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!win || !doc) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.close();

  const head = doc.head || doc.getElementsByTagName('head')[0];
  const body = doc.body;
  if (!head || !body) {
    document.body.removeChild(iframe);
    return;
  }

  const titleEl = doc.createElement('title');
  titleEl.textContent = `ค่าเที่ยวรถบริษัท - ${meta.travelerTitle} (${meta.startDate} ถึง ${meta.endDate})`;
  head.appendChild(titleEl);

  const styleEl = doc.createElement('style');
  styleEl.textContent = `
    @page {
      size: A4 landscape;
      margin: 7mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #0F172A;
      font-family: 'Sarabun', 'Noto Sans Thai', 'Prompt', 'Tahoma', system-ui, sans-serif;
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
  `;
  head.appendChild(styleEl);

  const wrapper = createDocEl(doc, 'div', {
    width: '100%',
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    padding: '2px 0',
  });

  // Official Company Header
  const headerBar = createDocEl(doc, 'div', {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottom: '2px solid #1E3A8A',
    paddingBottom: '8px',
    marginBottom: '10px',
    gap: '12px',
  });

  const leftBrand = createDocEl(doc, 'div', { display: 'flex', alignItems: 'center', gap: '12px' });

  // Exact system company emblem SVG (matching TotalEmblem in src/components/TotalLogo.tsx)
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const createSvgEl = (tag: string, attrs: Record<string, string>) => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    return node;
  };
  const emblemSvg = createSvgEl('svg', {
    viewBox: '14 14 228 228',
    width: '42',
    height: '42',
    fill: 'none',
    'aria-label': 'TOTAL Foods & Beverage Logo',
  });
  const defs = createSvgEl('defs', {});
  const clipPath = createSvgEl('clipPath', { id: 'printTotalEmblemClip' });
  clipPath.appendChild(createSvgEl('circle', { cx: '128', cy: '128', r: '95' }));
  defs.appendChild(clipPath);
  emblemSvg.appendChild(defs);
  emblemSvg.appendChild(
    createSvgEl('circle', {
      cx: '128',
      cy: '128',
      r: '102',
      fill: '#ffffff',
      stroke: '#1D5297',
      'stroke-width': '17',
    })
  );
  const innerGroup = createSvgEl('g', { 'clip-path': 'url(#printTotalEmblemClip)' });
  innerGroup.appendChild(
    createSvgEl('rect', { x: '0', y: '0', width: '256', height: '256', fill: '#ffffff' })
  );
  innerGroup.appendChild(createSvgEl('circle', { cx: '104', cy: '85', r: '14', fill: '#5A88B7' }));
  innerGroup.appendChild(
    createSvgEl('path', {
      d: 'M 110 100 C 136 68, 174 76, 193 103 C 208 123, 204 156, 189 176 C 174 196, 136 198, 113 186 C 90 175, 94 122, 110 100 Z',
      fill: '#1B75BC',
    })
  );
  innerGroup.appendChild(
    createSvgEl('path', {
      d: 'M 48 110 C 63 99, 86 103, 105 122 C 132 149, 170 145, 185 176 C 166 206, 120 218, 86 210 C 55 202, 40 167, 44 133 C 46 122, 47 114, 48 110 Z',
      fill: '#12376A',
    })
  );
  innerGroup.appendChild(
    createSvgEl('path', {
      d: 'M 105 122 C 124 110, 151 114, 166 133 C 180 151, 185 176, 166 195 C 147 210, 116 206, 105 191 C 86 166, 91 136, 105 122 Z',
      fill: '#174E93',
      opacity: '0.85',
    })
  );
  emblemSvg.appendChild(innerGroup);

  const logoBadge = createDocEl(doc, 'div', {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: '0',
    minWidth: '58px',
  });
  logoBadge.appendChild(emblemSvg);
  logoBadge.appendChild(
    createDocEl(
      doc,
      'div',
      {
        fontSize: '12px',
        fontWeight: '800',
        color: '#1D5297',
        letterSpacing: '0.8px',
        lineHeight: '1.05',
        marginTop: '2px',
      },
      'TOTAL'
    )
  );
  logoBadge.appendChild(
    createDocEl(
      doc,
      'div',
      {
        fontSize: '6.5px',
        fontWeight: '600',
        color: '#1D5297',
        lineHeight: '1.1',
      },
      'Foods & Beverage'
    )
  );

  const companyInfo = createDocEl(doc, 'div', {}, [
    createDocEl(
      doc,
      'div',
      { fontSize: '13.5px', fontWeight: '800', color: '#1E3A8A', letterSpacing: '0.2px' },
      'TOTAL FOODS & BEVERAGE CO., LTD.'
    ),
    createDocEl(
      doc,
      'div',
      { fontSize: '12px', fontWeight: '700', color: '#0F172A', marginTop: '1px' },
      'บริษัท โทเทิล ฟู้ดส์ แอนด์ เบฟเวอเรจ จำกัด'
    ),
    createDocEl(
      doc,
      'div',
      { fontSize: '8.5px', color: '#475569', marginTop: '2px' },
      '1129/1 Moo 3 Soi Tanpuying, Teparak Road, Ampur Muang, Samutprakarn 10270, (Thailand) | โทร. (662)-059-7599'
    ),
    createDocEl(
      doc,
      'div',
      { fontSize: '8.5px', color: '#475569' },
      '1129/1 หมู่ 3 ซอย ท่านผู้หญิง ถนน เทพารักษ์ อำเภอ เมือง สมุทรปราการ 10270 (ประเทศไทย)'
    ),
  ]);

  leftBrand.appendChild(logoBadge);
  leftBrand.appendChild(companyInfo);

  const rightDocMeta = createDocEl(doc, 'div', { textAlign: 'right' }, [
    createDocEl(
      doc,
      'div',
      { fontSize: '11.5px', fontWeight: '800', color: '#0F172A' },
      'ใบสรุปค่าเที่ยวรถบริษัทและค่าตอบแทนเดินทาง'
    ),
    createDocEl(
      doc,
      'div',
      { fontSize: '9.5px', fontWeight: '700', color: '#1D4ED8', marginTop: '3px' },
      meta.periodLabel || `วันที่ ${formatDateDDMMYYYY(meta.startDate)} - ${formatDateDDMMYYYY(meta.endDate)}`
    ),
    createDocEl(
      doc,
      'div',
      { fontSize: '9px', color: '#334155', marginTop: '2px' },
      `ประเภทงาน: ${jobLabel}  |  ผู้เดินทาง: ${meta.travelerTitle}`
    ),
  ]);

  headerBar.appendChild(leftBrand);
  headerBar.appendChild(rightDocMeta);
  wrapper.appendChild(headerBar);

  // 28-Column Table (Clean unnumbered headers matching company form colors)
  const colDefs: Array<{ label: string; bg: string; align: 'left' | 'center' | 'right' }> = [
    { label: 'ลำดับ', bg: '#FEF3C7', align: 'center' },
    { label: 'วันที่', bg: '#FEF3C7', align: 'center' },
    { label: 'ผู้เดินทาง', bg: '#FEF3C7', align: 'left' },
    { label: 'รอบ', bg: '#FEF3C7', align: 'center' },
    { label: 'ทะเบียนรถ', bg: '#FEF3C7', align: 'center' },
    { label: 'สถานที่', bg: '#FEF3C7', align: 'left' },
    { label: 'หมายเหตุ', bg: '#FEF3C7', align: 'left' },
    { label: 'จำนวนจุด', bg: '#FEF3C7', align: 'right' },
    { label: 'ไมล์ไป', bg: '#E2F0D9', align: 'right' },
    { label: 'ไมล์กลับ', bg: '#E2F0D9', align: 'right' },
    { label: 'ระยะทาง', bg: '#E2F0D9', align: 'right' },
    { label: `ค่าน้ำมัน\n(${kmPerL}กม./ลิตร)`, bg: '#E2F0D9', align: 'right' },
    { label: 'ค่าทางด่วน', bg: '#E2F0D9', align: 'right' },
    { label: 'ค่าจอดรถ', bg: '#E2F0D9', align: 'right' },
    { label: 'ค่าแรง\nคนขับ', bg: '#E2F0D9', align: 'right' },
    { label: 'ค่าแรง\nเด็กรถ', bg: '#E2F0D9', align: 'right' },
    { label: 'ต้นทุนรถ', bg: '#E2F0D9', align: 'right' },
    { label: 'รวม', bg: '#D9EAD3', align: 'right' },
    { label: 'ยอดรับ', bg: '#C6E0B4', align: 'right' },
    { label: 'ยอดส่ง', bg: '#C6E0B4', align: 'right' },
    { label: '% จัดส่ง', bg: '#C6E0B4', align: 'right' },
    { label: 'ตัวคูณ', bg: '#C6E0B4', align: 'right' },
    { label: 'เบี้ยเลี้ยง', bg: '#C6E0B4', align: 'right' },
    { label: 'Incentive', bg: '#C6E0B4', align: 'right' },
    { label: 'ปิด 100%', bg: '#C6E0B4', align: 'right' },
    { label: 'รวม', bg: '#B4D6A4', align: 'right' },
    { label: 'รวมค่าใช้จ่าย', bg: '#A9D08E', align: 'right' },
    { label: 'เฉลี่ย/แพค', bg: '#A9D08E', align: 'right' },
  ];

  const table = createDocEl(doc, 'table', {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '7.5px',
    fontVariantNumeric: 'tabular-nums',
    border: '1px solid #334155',
  });

  const thead = createDocEl(doc, 'thead', {});
  const headTr = createDocEl(doc, 'tr', {});
  colDefs.forEach((col, i) => {
    const th = createDocEl(
      doc,
      'th',
      {
        backgroundColor: col.bg,
        color: '#0F172A',
        fontWeight: '700',
        textAlign: 'center',
        padding: '4px 2px',
        border: '1px solid #475569',
        whiteSpace: 'pre-line',
        lineHeight: '1.2',
        minWidth: i === 5 ? '92px' : undefined,
      },
      col.label
    );
    headTr.appendChild(th);
  });
  thead.appendChild(headTr);
  table.appendChild(thead);

  const tbody = createDocEl(doc, 'tbody', {});

  const appendRow = (
    values: string[],
    opts: { isDayOff?: boolean; isTotal?: boolean; isAvg?: boolean } = {}
  ) => {
    const bg = opts.isDayOff
      ? '#09090B'
      : opts.isTotal
        ? '#F1F5F9'
        : opts.isAvg
          ? '#F8FAFC'
          : '#FFFFFF';
    const textColor = opts.isDayOff ? '#FFFFFF' : '#0F172A';
    const fontWeight = opts.isTotal || opts.isAvg || opts.isDayOff ? '700' : '400';

    const tr = createDocEl(doc, 'tr', { backgroundColor: bg, color: textColor });
    values.forEach((val, i) => {
      const td = createDocEl(
        doc,
        'td',
        {
          padding: '3.5px 2.5px',
          border: opts.isDayOff ? '1px solid #27272A' : '1px solid #94A3B8',
          textAlign: colDefs[i]?.align || 'left',
          fontWeight,
          whiteSpace: i === 5 || i === 6 ? 'normal' : 'nowrap',
          wordBreak: i === 5 || i === 6 ? 'break-word' : 'normal',
        },
        val
      );
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  };

  for (const r of ledger.rows) {
    if (r.isDayOff) {
      appendRow(
        [
          String(r.rowIndex),
          formatDateDDMMYYYY(r.tripDate),
          r.travelerName,
          '',
          r.vehiclePlate,
          r.location || 'วันหยุด',
          r.dayOffReason || r.note || 'วันหยุด',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
        ],
        { isDayOff: true }
      );
      continue;
    }

    appendRow([
      String(r.rowIndex),
      formatDateDDMMYYYY(r.tripDate),
      r.travelerName,
      String(r.rounds),
      r.vehiclePlate,
      r.location,
      r.note,
      r.stopCount > 0 ? formatThaiInt(r.stopCount) : '',
      r.startMileage !== null ? formatThaiInt(r.startMileage) : '',
      r.endMileage !== null ? formatThaiInt(r.endMileage) : '',
      r.distanceKm > 0 ? formatThaiInt(r.distanceKm) : '',
      r.fuelCost > 0 ? formatThaiNumeric(r.fuelCost) : '',
      r.tollFee > 0 ? formatThaiNumeric(r.tollFee) : '',
      r.parkingFee > 0 ? formatThaiNumeric(r.parkingFee) : '',
      formatThaiNumeric(r.driverWage),
      r.helperWage > 0 ? formatThaiNumeric(r.helperWage) : '',
      formatThaiNumeric(r.vehicleCost),
      formatThaiNumeric(r.subtotalVehicleCost),
      r.acceptedPacks > 0 ? formatThaiInt(r.acceptedPacks) : '',
      r.deliveredPacks > 0 ? formatThaiInt(r.deliveredPacks) : '',
      r.acceptedPacks > 0 ? `${r.deliveryPercent}%` : '',
      r.multiplier !== null ? formatThaiNumeric(r.multiplier) : '',
      r.allowanceFee > 0 ? formatThaiNumeric(r.allowanceFee) : '',
      r.incentiveAmount > 0 ? formatThaiNumeric(r.incentiveAmount) : '',
      r.closing100Bonus > 0 ? formatThaiNumeric(r.closing100Bonus) : '',
      r.subtotalReward > 0 ? formatThaiNumeric(r.subtotalReward) : '',
      formatThaiNumeric(r.grandTotalExpense),
      r.avgCostPerPack > 0 ? formatThaiNumeric(r.avgCostPerPack) : '',
    ]);
  }

  // Totals row
  appendRow(
    [
      '',
      '',
      '',
      '',
      '',
      'รวมทั้งหมด',
      '',
      ledger.totals.totalStops > 0 ? formatThaiInt(ledger.totals.totalStops) : '',
      '',
      '',
      formatThaiInt(ledger.totals.totalDistanceKm),
      formatThaiNumeric(ledger.totals.totalFuelCost),
      ledger.totals.totalTollFee > 0 ? formatThaiNumeric(ledger.totals.totalTollFee) : '',
      ledger.totals.totalParkingFee > 0 ? formatThaiNumeric(ledger.totals.totalParkingFee) : '',
      formatThaiNumeric(ledger.totals.totalDriverWage),
      ledger.totals.totalHelperWage > 0 ? formatThaiNumeric(ledger.totals.totalHelperWage) : '',
      formatThaiNumeric(ledger.totals.totalVehicleCost),
      formatThaiNumeric(ledger.totals.totalSubtotalVehicleCost),
      formatThaiInt(ledger.totals.totalAcceptedPacks),
      formatThaiInt(ledger.totals.totalDeliveredPacks),
      '',
      '',
      ledger.totals.totalAllowanceFee > 0 ? formatThaiNumeric(ledger.totals.totalAllowanceFee) : '',
      ledger.totals.totalIncentive > 0 ? formatThaiNumeric(ledger.totals.totalIncentive) : '',
      ledger.totals.totalClosing100 > 0 ? formatThaiNumeric(ledger.totals.totalClosing100) : '',
      ledger.totals.totalSubtotalReward > 0 ? formatThaiNumeric(ledger.totals.totalSubtotalReward) : '',
      formatThaiNumeric(ledger.totals.totalGrandExpense),
      '',
    ],
    { isTotal: true }
  );

  // Averages row
  appendRow(
    [
      '',
      '',
      '',
      '',
      '',
      'ค่าเฉลี่ยรวม',
      '',
      '',
      '',
      '',
      formatThaiInt(ledger.averages.avgDistanceKm),
      formatThaiNumeric(ledger.averages.avgFuelCost),
      ledger.averages.avgTollFee > 0 ? formatThaiNumeric(ledger.averages.avgTollFee) : '',
      ledger.averages.avgParkingFee > 0 ? formatThaiNumeric(ledger.averages.avgParkingFee) : '',
      formatThaiNumeric(ledger.averages.avgDriverWage),
      ledger.averages.avgHelperWage > 0 ? formatThaiNumeric(ledger.averages.avgHelperWage) : '',
      formatThaiNumeric(ledger.averages.avgVehicleCost),
      formatThaiNumeric(ledger.averages.avgSubtotalVehicleCost),
      formatThaiInt(ledger.averages.avgAcceptedPacks),
      formatThaiInt(ledger.averages.avgDeliveredPacks),
      `${ledger.averages.avgDeliveryPercent}%`,
      ledger.averages.avgMultiplier !== null ? formatThaiNumeric(ledger.averages.avgMultiplier) : '',
      ledger.averages.avgAllowanceFee > 0 ? formatThaiNumeric(ledger.averages.avgAllowanceFee) : '',
      ledger.averages.avgIncentive > 0 ? formatThaiNumeric(ledger.averages.avgIncentive) : '',
      ledger.averages.avgClosing100 > 0 ? formatThaiNumeric(ledger.averages.avgClosing100) : '',
      ledger.averages.avgSubtotalReward > 0 ? formatThaiNumeric(ledger.averages.avgSubtotalReward) : '',
      formatThaiNumeric(ledger.averages.avgGrandExpense),
      ledger.averages.avgCostPerPack > 0 ? formatThaiNumeric(ledger.averages.avgCostPerPack) : '',
    ],
    { isAvg: true }
  );

  table.appendChild(tbody);
  wrapper.appendChild(table);

  // Bottom Summary Box + Notes + Approval Signatures
  const footerGrid = createDocEl(doc, 'div', {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '16px',
    marginTop: '14px',
    pageBreakInside: 'avoid',
    breakInside: 'avoid',
  });

  const summaryTable = createDocEl(doc, 'table', {
    width: '240px',
    borderCollapse: 'collapse',
    fontSize: '8.5px',
    fontVariantNumeric: 'tabular-nums',
    border: '1px solid #334155',
    flexShrink: '0',
  });
  const sumHeadCell = createDocEl(
    doc,
    'th',
    {
      padding: '4px 8px',
      border: '1px solid #334155',
      fontWeight: '700',
      textAlign: 'center',
      backgroundColor: '#F1F5F9',
    },
    'สรุปค่าใช้จ่ายเดินทาง และวันทำงาน'
  );
  sumHeadCell.colSpan = 3;
  summaryTable.appendChild(createDocEl(doc, 'tr', {}, [sumHeadCell]));

  const phoneAllowanceVal = meta.isWeek2 ? round2(meta.phoneAllowance ?? 0) : 0;
  const diligenceBonusVal = meta.isWeek2 ? round2(meta.diligenceBonus ?? 0) : 0;
  const summaryGrandTotal = round2(
    ledger.summary.totalRewardPayable + phoneAllowanceVal + diligenceBonusVal
  );

  const summaryRows: Array<[string, string, string, boolean?]> = [
    ['จำนวนวันทำงาน', formatThaiInt(meta.workingDays), 'วัน'],
    ['เที่ยววิ่งทั้งหมด', formatThaiInt(ledger.summary.totalTrips), 'เที่ยว'],
    [
      'เฉลี่ยวิ่ง / เที่ยว',
      formatThaiNumeric(
        ledger.summary.avgRoundsPerTrip,
        ledger.summary.avgRoundsPerTrip % 1 === 0 ? 0 : 2
      ),
      'รอบ',
    ],
    ['ค่าเบี้ยเลี้ยง', formatThaiNumeric(ledger.summary.totalRewardPayable), 'บาท'],
    ...(meta.isWeek2
      ? ([
          ['ค่าโทรศัพท์', formatThaiNumeric(phoneAllowanceVal), 'บาท'],
          [
            ledger.totals.dayOffCount > 0 ? 'เบี้ยขยัน (มีวันลา/หยุด)' : 'เบี้ยขยัน',
            formatThaiNumeric(diligenceBonusVal),
            'บาท',
          ],
        ] as Array<[string, string, string, boolean?]>)
      : []),
    ['รวม', formatThaiNumeric(summaryGrandTotal), 'บาท', true],
  ];

  for (const [label, val, unit, isBold] of summaryRows) {
    summaryTable.appendChild(
      createDocEl(doc, 'tr', { backgroundColor: isBold ? '#F8FAFC' : '#FFFFFF' }, [
        createDocEl(
          doc,
          'td',
          {
            padding: '4px 8px',
            border: '1px solid #94A3B8',
            fontWeight: isBold ? '700' : '500',
          },
          label
        ),
        createDocEl(
          doc,
          'td',
          {
            padding: '4px 8px',
            border: '1px solid #94A3B8',
            textAlign: 'right',
            fontWeight: '700',
            width: '70px',
          },
          val
        ),
        createDocEl(
          doc,
          'td',
          {
            padding: '4px 8px',
            border: '1px solid #94A3B8',
            textAlign: 'center',
            width: '38px',
          },
          unit
        ),
      ])
    );
  }

  const noteBox = createDocEl(
    doc,
    'div',
    {
      flex: '1',
      padding: '8px 10px',
      border: '1px solid #CBD5E1',
      borderRadius: '4px',
      backgroundColor: '#F8FAFC',
      fontSize: '8.5px',
      minHeight: '78px',
    },
    [
      createDocEl(doc, 'div', { fontWeight: '700', color: '#0F172A', marginBottom: '4px' }, 'หมายเหตุ / บันทึกวันหยุด'),
      createDocEl(
        doc,
        'div',
        { color: '#334155', lineHeight: '1.5' },
        formatDayOffSummaryText(ledger.summary.dayOffNotes, meta.extraFooterNote)
      ),
    ]
  );

  const signBox = createDocEl(doc, 'div', {
    display: 'flex',
    gap: '16px',
    paddingTop: '10px',
    flexShrink: '0',
  });
  for (const roleLabel of ['ผู้จัดทำรายงาน', 'ผู้ตรวจสอบ (บัญชี)', 'ผู้อนุมัติ']) {
    signBox.appendChild(
      createDocEl(doc, 'div', { width: '112px', textAlign: 'center', fontSize: '8.5px', color: '#334155' }, [
        createDocEl(doc, 'div', { borderBottom: '1px solid #64748B', height: '26px', marginBottom: '4px' }),
        createDocEl(doc, 'div', { fontWeight: '600' }, roleLabel),
        createDocEl(doc, 'div', { fontSize: '7.5px', color: '#64748B', marginTop: '2px' }, 'วันที่ ....../....../......'),
      ])
    );
  }

  footerGrid.appendChild(summaryTable);
  footerGrid.appendChild(noteBox);
  footerGrid.appendChild(signBox);
  wrapper.appendChild(footerGrid);

  body.appendChild(wrapper);

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  win.onafterprint = cleanup;
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      // Fallback cleanup in case browser does not fire onafterprint
      setTimeout(cleanup, 2000);
    }
  }, 120);
}

