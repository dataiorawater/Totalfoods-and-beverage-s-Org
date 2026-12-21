import * as XLSX from 'xlsx';
import type {
  DailyFuelPriceRecord,
  PartnerTripFeeConfig,
  PartnerTripLedgerSummary,
} from '../types';
import {
  formatDateShortSlash,
  formatNumber2,
  formatNumber3,
} from './partnerTripFeeCalculator';

function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Build rowSpan map for the Date column so consecutive trips on the same date merge cleanly,
 * matching the reference Excel/Print forms.
 */
export function buildDateRowSpanMap(
  rowsOrDates: Array<string | { tripDate: string; isDayOff?: boolean }>
): number[] {
  const keys = rowsOrDates.map((item) =>
    typeof item === 'string'
      ? item
      : `${item.tripDate}__${item.isDayOff ? 'dayoff' : 'work'}`
  );
  const spans = new Array<number>(keys.length).fill(0);
  let i = 0;
  while (i < keys.length) {
    let j = i + 1;
    while (j < keys.length && keys[j] === keys[i]) {
      j += 1;
    }
    spans[i] = j - i;
    i = j;
  }
  return spans;
}

export function printPartnerTripFees(
  ledger: PartnerTripLedgerSummary,
  config: PartnerTripFeeConfig
): void {
  const dateSpans = buildDateRowSpanMap(ledger.rows);

  const bodyRowsHtml = ledger.rows
    .map((r, idx) => {
      const span = dateSpans[idx];
      if (r.isDayOff) {
        const dateCell =
          span > 0
            ? `<td rowspan="${span}" class="c dayoff-date">${escapeHtml(formatDateShortSlash(r.tripDate))}</td>`
            : '';
        return `
          <tr class="dayoff-row">
            <td class="c">-</td>
            ${dateCell}
            <td class="c">-</td>
            <td class="l bold">วันหยุด / ไม่ได้ออกวิ่งงาน</td>
            <td colspan="2" class="c dayoff-reason">${escapeHtml(r.dayOffReason || 'วันหยุด')}</td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td class="c">${escapeHtml(r.vehiclePlate)}</td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
          </tr>
        `;
      }

      const dateCell =
        span > 0
          ? `<td rowspan="${span}" class="c date-cell">${escapeHtml(formatDateShortSlash(r.tripDate))}</td>`
          : '';
      return `
        <tr>
          <td class="c">${r.rowIndex}</td>
          ${dateCell}
          <td class="c">${escapeHtml(r.customerCode)}</td>
          <td class="l">${escapeHtml(r.customerName)}</td>
          <td class="c">${escapeHtml(r.billNumber)}</td>
          <td class="c">${escapeHtml(r.locationArea)}</td>
          <td class="r">${escapeHtml(formatNumber2(r.qty350ml, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.qty600ml, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.qty1500ml, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.freebie600ml, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.totalWaterPacks, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.dishSoapCartons, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.fuelPriceUsed, true))}</td>
          <td class="c">${escapeHtml(r.vehiclePlate)}</td>
          <td class="r">${escapeHtml(formatNumber2(r.weightKg, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.roundTripDistanceKm, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.waterTripFee, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.dishSoapTripFee, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.specialAmount, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.fuelCost, true))}</td>
          <td class="r">${escapeHtml(formatNumber2(r.miscCost, true))}</td>
          <td class="r">${escapeHtml(formatNumber3(r.avgCostPerPack, true))}</td>
        </tr>
      `;
    })
    .join('');

  const t = ledger.totals;
  const a = ledger.averages;
  const steps4 = [0, 1, 2, 3].map((idx) => ledger.incentiveResults[idx]);

  const incentiveRowHtml = ledger.showIncentiveInPeriod
    ? `
      <tr class="inc-head-row">
        <td colspan="16" rowspan="2" class="c inc-title">Incentive เพิ่มเติม</td>
        <td class="c bold">Step 1</td>
        <td class="c bold">Step 2</td>
        <td class="c bold">Step 3</td>
        <td class="c bold">Step 4</td>
        <td colspan="2" class="c bold">รวมทั้งสิ้น</td>
      </tr>
      <tr class="inc-val-row">
        ${steps4
          .map(
            (st) =>
              `<td class="r">${st && st.earnedAmount > 0 ? escapeHtml(formatNumber2(st.earnedAmount)) : '-'}</td>`
          )
          .join('')}
        <td class="r bold grand-red">${escapeHtml(formatNumber2(ledger.grandTotalWithIncentive))}</td>
        <td class="r bold">${escapeHtml(formatNumber3(ledger.grandAvgCostPerPack))}</td>
      </tr>
    `
    : '';

  const rulesHtml = (config.incentiveSteps || [])
    .map(
      (st) =>
        `<div>- Step ${st.stepNumber} ${escapeHtml(st.description)} ได้เพิ่ม ${st.bonusAmount.toLocaleString('en-US')} บาท</div>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>สรุปค่าเที่ยวรถร่วม - ${escapeHtml(ledger.driverName)} (${escapeHtml(ledger.periodCodeLabel)})</title>
  <style>
    @page { size: A4 landscape; margin: 7mm 6mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: "Sarabun", "TH Sarabun New", "Tahoma", sans-serif;
      color: #000;
      font-size: 9.5px;
      line-height: 1.25;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 5px;
      padding: 0 2px;
    }
    .driver-title {
      font-size: 14px;
      font-weight: 700;
      margin-left: 16%;
    }
    .period-code {
      font-size: 11px;
      font-weight: 700;
    }
    table.ledger {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    table.ledger th,
    table.ledger td {
      border: 1px solid #000;
      padding: 2px 3px;
      vertical-align: middle;
      overflow-wrap: break-word;
      word-break: break-word;
    }
    table.ledger th {
      text-align: center;
      font-weight: 700;
      font-size: 8.5px;
      background: #fff;
      line-height: 1.2;
      padding: 4px 2px;
    }
    .c { text-align: center; }
    .l { text-align: left; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
    .bold { font-weight: 700; }
    .date-cell { vertical-align: middle; background: #fff; }
    tr.dayoff-row td { background: #18181b; color: #fff; border-color: #27272a; }
    .dayoff-date { vertical-align: middle; font-weight: 700; }
    .dayoff-reason { color: #fcd34d; font-weight: 700; }
    .sum-row td { font-weight: 700; background: #fafafa; }
    .avg-row td { background: #fff; }
    .total-price-row td { font-weight: 700; font-size: 10px; }
    .inc-title { font-size: 13px; font-weight: 700; }
    .grand-red { color: #dc2626; font-size: 10.5px; }
    .bottom-summary {
      margin-top: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      page-break-inside: avoid;
    }
    .rules-box {
      font-size: 10.5px;
      line-height: 1.6;
      padding-left: 12px;
    }
    .rules-title {
      font-weight: 700;
      margin-bottom: 3px;
    }
    table.monthly-box {
      border-collapse: collapse;
      min-width: 310px;
      font-size: 10.5px;
    }
    table.monthly-box th,
    table.monthly-box td {
      border: 1px solid #000;
      padding: 4px 8px;
    }
    table.monthly-box th {
      text-align: center;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="driver-title">${escapeHtml(ledger.driverName)}</div>
    <div class="period-code">เลขที่ ${escapeHtml(ledger.periodCodeLabel)}</div>
  </div>

  <table class="ledger">
    <thead>
      <tr>
        <th style="width:2.5%">ลำดับ</th>
        <th style="width:4.8%">วันที่</th>
        <th style="width:4.6%">รหัสลูกค้า</th>
        <th style="width:11.5%">ชื่อลูกค้า</th>
        <th style="width:5.6%">เลขที่บิล</th>
        <th style="width:6.2%">สถานที่</th>
        <th style="width:4.3%">ไอโอร่า/<br/>ยาวาย 350 ml. (แพ็ค)</th>
        <th style="width:4.3%">ไอโอร่า/<br/>ยาวาย 600 ml. (แพ็ค)</th>
        <th style="width:4.3%">ไอโอร่า/<br/>ยาวาย 1500 ml. (แพ็ค)</th>
        <th style="width:4.1%">แถม<br/>ไอโอร่า/ยาวาย 600ml. (แพ็ค)</th>
        <th style="width:4.2%">รวม</th>
        <th style="width:4.3%">น้ำยาล้างจาน โมโม่ 545 g. (ลัง)</th>
        <th style="width:3.8%">ราคาน้ำมัน</th>
        <th style="width:4.5%">ทะเบียน</th>
        <th style="width:4.6%">น้ำหนัก</th>
        <th style="width:3.9%">ระยะทาง</th>
        <th style="width:4.4%">ค่าเที่ยว<br/>(น้ำดื่ม)</th>
        <th style="width:4.1%">ค่าเที่ยว<br/>(น้ำยาล้างจาน)</th>
        <th style="width:3.5%">พิเศษ</th>
        <th style="width:4.2%">ค่าน้ำมัน</th>
        <th style="width:4.1%">ค่าใช้จ่ายเบ็ดเตล็ด</th>
        <th style="width:4.2%">ค่าขนส่งเฉลี่ย</th>
      </tr>
    </thead>
    <tbody>
      ${
        bodyRowsHtml ||
        `<tr><td colspan="22" class="c" style="padding:18px;">ไม่มีรายการวิ่งงานในงวดที่เลือก</td></tr>`
      }
      <tr class="sum-row">
        <td colspan="6" class="c">รวม</td>
        <td class="r">${escapeHtml(formatNumber2(t.qty350ml))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.qty600ml))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.qty1500ml))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.freebie600ml))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.totalWaterPacks))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.dishSoapCartons))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.fuelPriceSum))}</td>
        <td class="c">-</td>
        <td class="r">${escapeHtml(formatNumber2(t.weightKg))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.roundTripDistanceKm))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.waterTripFee))}</td>
        <td class="r">${t.dishSoapTripFee > 0 ? escapeHtml(formatNumber2(t.dishSoapTripFee)) : '-'}</td>
        <td class="r">${t.specialAmount > 0 ? escapeHtml(formatNumber2(t.specialAmount)) : '-'}</td>
        <td class="r">${escapeHtml(formatNumber2(t.fuelCost))}</td>
        <td class="r">${escapeHtml(formatNumber2(t.miscCost))}</td>
        <td class="r"></td>
      </tr>
      <tr class="avg-row">
        <td colspan="6" class="c bold">ค่าเฉลี่ย</td>
        <td class="r">${escapeHtml(formatNumber2(a.qty350ml, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.qty600ml, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.qty1500ml, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.freebie600ml, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.totalWaterPacks, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.dishSoapCartons, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.fuelPriceAvg, true))}</td>
        <td class="c"></td>
        <td class="r">${escapeHtml(formatNumber2(a.weightKg, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.roundTripDistanceKm, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.waterTripFee, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.dishSoapTripFee, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.specialAmount, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.fuelCost, true))}</td>
        <td class="r">${escapeHtml(formatNumber2(a.miscCost, true))}</td>
        <td class="r bold">${escapeHtml(formatNumber3(a.avgCostPerPack, true))}</td>
      </tr>
      <tr class="total-price-row">
        <td colspan="20" class="c">Total Price (รายเดือน+ค่าน้ำมัน+ค่าทางด่วน) วันที่ ${escapeHtml(ledger.periodCodeLabel)}</td>
        <td colspan="2" class="r bold">${escapeHtml(formatNumber2(t.totalPriceBeforeIncentive))}</td>
      </tr>
      ${incentiveRowHtml}
    </tbody>
  </table>

  <div class="bottom-summary">
    <div class="rules-box">
      <div class="rules-title">Incentive เพิ่มเติม</div>
      ${rulesHtml}
      ${
        ledger.dayOffNotes.length > 0
          ? `<div style="margin-top:8px;">
              <div class="rules-title">สรุปวันหยุด / ลางานประจำเดือน (${ledger.dayOffNotes.length} วัน)</div>
              ${ledger.dayOffNotes
                .map(
                  (d) =>
                    `<div>- วันที่ ${escapeHtml(formatDateShortSlash(d.date))} : ${escapeHtml(d.reason)}</div>`
                )
                .join('')}
            </div>`
          : ''
      }
    </div>

    <table class="monthly-box">
      <thead>
        <tr>
          <th colspan="3">*** ข้อมูลการทำงานของงวดวันที่ ${escapeHtml(ledger.fullMonthLabel)} ***</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>จำนวนการลางาน/ขาดงาน/วันหยุด</td>
          <td class="c bold" style="width:95px;">${ledger.monthlyAbsenceDays}</td>
          <td class="c" style="width:48px;">วัน</td>
        </tr>
        <tr>
          <td>จำนวนรอบที่ทำได้</td>
          <td class="c bold">${ledger.monthlyTripCount}</td>
          <td class="c">เที่ยว</td>
        </tr>
        <tr>
          <td>จำนวนแพ็คทั้งหมด</td>
          <td class="c bold">${escapeHtml(formatNumber2(ledger.monthlyTotalPacks))}</td>
          <td class="c">แพ็ค</td>
        </tr>
        <tr>
          <td>ค่าเที่ยวทั้งหมด</td>
          <td class="c bold">${escapeHtml(formatNumber2(ledger.monthlyTotalTripFeesWithIncentive))}</td>
          <td class="c">บาท</td>
        </tr>
      </tbody>
    </table>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 300);
}

export function exportPartnerTripFeesToExcel(
  ledger: PartnerTripLedgerSummary,
  config: PartnerTripFeeConfig,
  fuelPrices: DailyFuelPriceRecord[]
): void {
  const wb = XLSX.utils.book_new();

  const headers = [
    'ลำดับ',
    'วันที่',
    'รหัสลูกค้า',
    'ชื่อลูกค้า',
    'เลขที่บิล',
    'สถานที่',
    'ไอโอร่า/ยาวาย 350 ml. (แพ็ค)',
    'ไอโอร่า/ยาวาย 600 ml. (แพ็ค)',
    'ไอโอร่า/ยาวาย 1500 ml. (แพ็ค)',
    'แถม ไอโอร่า/ยาวาย 600ml. (แพ็ค)',
    'รวม',
    'น้ำยาล้างจาน โมโม่ 545 g. (ลัง)',
    'ราคาน้ำมัน',
    'ทะเบียน',
    'น้ำหนัก',
    'ระยะทาง',
    'ค่าเที่ยว (น้ำดื่ม)',
    'ค่าเที่ยว (น้ำยาล้างจาน)',
    'พิเศษ',
    'ค่าน้ำมัน',
    'ค่าใช้จ่ายเบ็ดเตล็ด',
    'ค่าขนส่งเฉลี่ย',
  ];

  const sheetRows: Array<Array<string | number>> = [
    [ledger.driverName, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', `เลขที่ ${ledger.periodCodeLabel}`, ''],
    headers,
    ...ledger.rows.map((r) =>
      r.isDayOff
        ? [
            '-',
            formatDateShortSlash(r.tripDate),
            '-',
            '[วันหยุด] วันหยุด / ไม่ได้ออกวิ่งงาน',
            '-',
            r.dayOffReason || 'วันหยุด',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            r.vehiclePlate,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
          ]
        : [
            r.rowIndex,
            formatDateShortSlash(r.tripDate),
            r.customerCode,
            r.customerName,
            r.billNumber,
            r.locationArea,
            r.qty350ml || '',
            r.qty600ml || '',
            r.qty1500ml || '',
            r.freebie600ml || '',
            r.totalWaterPacks || '',
            r.dishSoapCartons || '',
            r.fuelPriceUsed,
            r.vehiclePlate,
            r.weightKg,
            r.roundTripDistanceKm,
            r.waterTripFee,
            r.dishSoapTripFee || '',
            r.specialAmount || '',
            r.fuelCost,
            r.miscCost,
            r.avgCostPerPack,
          ]
    ),
  ];

  const t = ledger.totals;
  const a = ledger.averages;
  sheetRows.push([
    'รวม',
    '',
    '',
    '',
    '',
    '',
    t.qty350ml,
    t.qty600ml,
    t.qty1500ml,
    t.freebie600ml,
    t.totalWaterPacks,
    t.dishSoapCartons,
    t.fuelPriceSum,
    '-',
    t.weightKg,
    t.roundTripDistanceKm,
    t.waterTripFee,
    t.dishSoapTripFee,
    t.specialAmount,
    t.fuelCost,
    t.miscCost,
    '',
  ]);
  sheetRows.push([
    'ค่าเฉลี่ย',
    '',
    '',
    '',
    '',
    '',
    a.qty350ml,
    a.qty600ml,
    a.qty1500ml,
    a.freebie600ml,
    a.totalWaterPacks,
    a.dishSoapCartons,
    a.fuelPriceAvg,
    '',
    a.weightKg,
    a.roundTripDistanceKm,
    a.waterTripFee,
    a.dishSoapTripFee,
    a.specialAmount,
    a.fuelCost,
    a.miscCost,
    a.avgCostPerPack,
  ]);
  sheetRows.push([
    `Total Price (รายเดือน+ค่าน้ำมัน+ค่าทางด่วน) วันที่ ${ledger.periodCodeLabel}`,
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
    t.totalPriceBeforeIncentive,
    '',
  ]);

  if (ledger.showIncentiveInPeriod) {
    const steps4 = [0, 1, 2, 3].map((idx) => ledger.incentiveResults[idx]?.earnedAmount || 0);
    sheetRows.push([
      'Incentive เพิ่มเติม',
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
      'Step 1',
      'Step 2',
      'Step 3',
      'Step 4',
      'รวมทั้งสิ้น',
      'ค่าขนส่งเฉลี่ยสุทธิ',
    ]);
    sheetRows.push([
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
      steps4[0],
      steps4[1],
      steps4[2],
      steps4[3],
      ledger.grandTotalWithIncentive,
      ledger.grandAvgCostPerPack,
    ]);
  }

  sheetRows.push([]);
  sheetRows.push([`*** ข้อมูลการทำงานของงวดวันที่ ${ledger.fullMonthLabel} ***`, '', '']);
  sheetRows.push(['จำนวนการลางาน/ขาดงาน/วันหยุด', ledger.monthlyAbsenceDays, 'วัน']);
  sheetRows.push(['จำนวนรอบที่ทำได้', ledger.monthlyTripCount, 'เที่ยว']);
  sheetRows.push(['จำนวนแพ็คทั้งหมด', ledger.monthlyTotalPacks, 'แพ็ค']);
  sheetRows.push(['ค่าเที่ยวทั้งหมด', ledger.monthlyTotalTripFeesWithIncentive, 'บาท']);

  const wsLedger = XLSX.utils.aoa_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, wsLedger, 'สรุปค่าเที่ยวรถร่วม');

  const criteriaRows: Array<Array<string | number>> = [
    ['เกณฑ์คำนวณค่าเที่ยวรถร่วม', 'ค่าที่ตั้งไว้', 'หน่วย'],
    ...config.packRateTiers.map((tier, idx) => [
      `เรทที่ ${idx + 1} (${tier.packThreshold} แพ็ค)`,
      tier.feeAmount,
      'บาท/เที่ยว',
    ]),
    ['ค่าเที่ยวน้ำยาล้างจาน', config.dishSoapRatePerCarton, 'บาท/ลัง'],
    ['อัตราสิ้นเปลืองน้ำมัน', config.fuelConsumptionKmPerLiter, 'กม./ลิตร'],
    ['ค่าใช้จ่ายเบ็ดเตล็ด', config.miscCostPerKm, 'บาท/กม.'],
    ['ราคาน้ำมันสำรองเริ่มต้น', config.fallbackFuelPrice, 'บาท/ลิตร'],
    ['น้ำหนัก 350 ml.', config.weight350mlKg, 'กก./แพ็ค'],
    ['น้ำหนัก 600 ml. (รวมแถม)', config.weight600mlKg, 'กก./แพ็ค'],
    ['น้ำหนัก 1500 ml.', config.weight1500mlKg, 'กก./แพ็ค'],
    [],
    ['เกณฑ์ Incentive เพิ่มเติม', 'จำนวนเที่ยวขั้นต่ำ/เดือน', 'โบนัส (บาท)', 'เงื่อนไขไม่ขาดไม่ลา'],
    ...config.incentiveSteps.map((st) => [
      `Step ${st.stepNumber}: ${st.description}`,
      st.minMonthlyTrips,
      st.bonusAmount,
      st.requireZeroAbsence ? 'ต้อง 0 วัน' : 'ไม่จำกัด',
    ]),
    [],
    ['ประวัติราคาน้ำมันดีเซล ปตท. รายวัน', 'ราคา (บาท/ลิตร)', 'แหล่งข้อมูล'],
    ...fuelPrices.slice(0, 90).map((f) => [f.priceDate, f.pricePerLiter, f.source || f.fuelType]),
  ];

  const wsCriteria = XLSX.utils.aoa_to_sheet(criteriaRows);
  XLSX.utils.book_append_sheet(wb, wsCriteria, 'เกณฑ์และราคาน้ำมัน');

  const safeDriver = ledger.driverName.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_');
  const safePeriod = ledger.periodCodeLabel.replace(/\//g, '-');
  XLSX.writeFile(wb, `ค่าเที่ยวรถร่วม_${safeDriver}_${safePeriod}.xlsx`);
}
