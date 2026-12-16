import { Customer, Order, StoreCheckIn } from '../types';
import { getStatusLabelThai } from './googleSheets';
import { calculateDistanceMeters, extractCustomerCoords, formatDistance } from '../utils/geoUtils';
import { parseDateRobust } from '../utils/dateUtils';

export interface ExcelExportOptions {
  month?: string; // e.g. "2026-09" or "all"
  salespersonId?: string; // "all" or specific
  salespersonName?: string; // optional name fallback for matching check-ins
  status?: string; // "all" or specific
}

function getMonthKeyFromDate(rawDate?: string): string {
  if (!rawDate) return '';
  const trimmed = String(rawDate).trim();
  if (!trimmed) return '';
  const d = parseDateRobust(trimmed);
  if (isNaN(d.getTime())) return trimmed.slice(0, 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getBangkokDateYmd(): string {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bkk = new Date(utc + 7 * 3600000);
  return `${bkk.getFullYear()}-${String(bkk.getMonth() + 1).padStart(2, '0')}-${String(
    bkk.getDate()
  ).padStart(2, '0')}`;
}

export const exportOrdersToExcel = async (
  orders: Order[],
  options: ExcelExportOptions = {}
) => {
  const XLSX = await import('xlsx');
  let filtered = [...orders];

  if (options.month && options.month !== 'all') {
    filtered = filtered.filter((ord) => getMonthKeyFromDate(ord.createdAt) === options.month);
  }

  if (options.salespersonId && options.salespersonId !== 'all') {
    filtered = filtered.filter((ord) => ord.salespersonId === options.salespersonId);
  }

  if (options.status && options.status !== 'all') {
    filtered = filtered.filter((ord) => ord.status === options.status);
  }

  // 1. Detailed Orders Sheet
  const orderRows = filtered.map((ord, idx) => {
    const d = ord.createdAt ? parseDateRobust(ord.createdAt) : new Date(NaN);
    const dateFormatted = !isNaN(d.getTime())
      ? d.toLocaleDateString('th-TH', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
      : String(ord.createdAt || '').slice(0, 10) || '-';
    const timeFormatted = !isNaN(d.getTime())
      ? d.toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '-';

    const itemsSummary = ord.items
      .map((it) => `${it.name} (x${it.quantity})`)
      .join('; ');

    const totalQty = ord.items.reduce((sum, it) => sum + it.quantity, 0);

    return {
      'ลำดับ': idx + 1,
      'เลขที่ออเดอร์': ord.orderNumber,
      'วันที่': dateFormatted,
      'เวลา': timeFormatted,
      'พนักงานขาย (เซลล์)': ord.salespersonName,
      'ชื่อลูกค้า': ord.customerName,
      'เบอร์โทรศัพท์': ord.customerPhone,
      'รายการสินค้า': itemsSummary,
      'จำนวนรวม (ชิ้น)': totalQty,
      'ยอดรวมก่อนลด (บาท)': ord.totalAmount,
      'ส่วนลด (บาท)': ord.discount || 0,
      'ยอดเงินสุทธิ (บาท)': ord.netAmount,
      'วิธีชำระเงิน': ord.paymentMethod === 'transfer' ? 'โอนเงิน' : ord.paymentMethod === 'credit' ? 'เครดิต' : 'เงินสด',
      'ใบกำกับภาษี': ord.requireTaxInvoice ? `ต้องการ (${ord.taxInvoiceDetails?.companyName || ord.customerName}${ord.taxInvoiceDetails?.taxId ? ` เลขผู้เสียภาษี: ${ord.taxInvoiceDetails.taxId}` : ''}${ord.taxInvoiceDetails?.branchType === 'branch' ? ` สาขา: ${ord.taxInvoiceDetails.branchNumber || '-'}` : ' (สนง.ใหญ่)'})` : 'ไม่ต้องการ',
      'สถานะการจัดส่ง': getStatusLabelThai(ord.status),
      'หมายเหตุ': ord.note || '-',
      'ที่อยู่ / พิกัด Google Maps': ord.location.mapsUrl || ord.location.address || '-',
    };
  });

  // 2. Monthly / Salesperson Summary Sheet (exclude cancelled orders from revenue)
  const salesSummaryMap: Record<
    string,
    { name: string; count: number; activeCount: number; totalRevenue: number; completedCount: number }
  > = {};
  filtered.forEach((ord) => {
    const key = ord.salespersonName || 'ไม่ระบุ';
    if (!salesSummaryMap[key]) {
      salesSummaryMap[key] = { name: key, count: 0, activeCount: 0, totalRevenue: 0, completedCount: 0 };
    }
    salesSummaryMap[key].count += 1;
    if (ord.status !== 'cancelled') {
      salesSummaryMap[key].activeCount += 1;
      salesSummaryMap[key].totalRevenue += ord.netAmount || 0;
    }
    if (ord.status === 'completed') {
      salesSummaryMap[key].completedCount += 1;
    }
  });

  const summaryRows = Object.values(salesSummaryMap).map((item, idx) => ({
    'ลำดับ': idx + 1,
    'พนักงานขาย': item.name,
    'จำนวนออเดอร์ทั้งหมด': item.count,
    'ส่งมอบสำเร็จแล้ว': item.completedCount,
    'ยอดขายสุทธิไม่รวมยกเลิก (บาท)': item.totalRevenue,
    'ยอดเฉลี่ยต่อออเดอร์ (บาท)':
      item.activeCount > 0 ? Math.round(item.totalRevenue / item.activeCount) : 0,
  }));

  // Overall totals (exclude cancelled orders from revenue)
  const nonCancelledOrders = filtered.filter((ord) => ord.status !== 'cancelled');
  const totalRevenue = nonCancelledOrders.reduce((sum, ord) => sum + (ord.netAmount || 0), 0);
  const totalCompletedRevenue = nonCancelledOrders
    .filter((ord) => ord.status === 'completed')
    .reduce((sum, ord) => sum + (ord.netAmount || 0), 0);

  const kpiRow = [
    { 'หัวข้อสรุป': 'จำนวนออเดอร์รวมทั้งหมด', 'ค่า': filtered.length },
    { 'หัวข้อสรุป': 'ออเดอร์ที่ใช้งาน (ไม่รวมยกเลิก)', 'ค่า': nonCancelledOrders.length },
    { 'หัวข้อสรุป': 'ยอดขายรวมสุทธิไม่รวมยกเลิก (บาท)', 'ค่า': totalRevenue },
    { 'หัวข้อสรุป': 'ยอดส่งมอบสำเร็จ (บาท)', 'ค่า': totalCompletedRevenue },
    {
      'หัวข้อสรุป': 'ยอดเฉลี่ยต่อออเดอร์ (บาท)',
      'ค่า': nonCancelledOrders.length ? Math.round(totalRevenue / nonCancelledOrders.length) : 0,
    },
    { 'หัวข้อสรุป': 'วันที่ออกรายงาน', 'ค่า': new Date().toLocaleString('th-TH') },
  ];

  // Create Workbook
  const wb = XLSX.utils.book_new();

  // Sheet 1: รายการออเดอร์ (17 columns matching orderRows keys)
  const wsOrders = XLSX.utils.json_to_sheet(orderRows);
  wsOrders['!cols'] = [
    { wch: 6 },  // ลำดับ
    { wch: 18 }, // เลขที่ออเดอร์
    { wch: 12 }, // วันที่
    { wch: 8 },  // เวลา
    { wch: 22 }, // พนักงานขาย
    { wch: 24 }, // ชื่อลูกค้า
    { wch: 14 }, // เบอร์โทร
    { wch: 35 }, // รายการสินค้า
    { wch: 16 }, // จำนวนรวม
    { wch: 18 }, // ยอดรวมก่อนลด
    { wch: 14 }, // ส่วนลด
    { wch: 18 }, // ยอดเงินสุทธิ
    { wch: 12 }, // วิธีชำระเงิน
    { wch: 34 }, // ใบกำกับภาษี
    { wch: 16 }, // สถานะการจัดส่ง
    { wch: 25 }, // หมายเหตุ
    { wch: 30 }, // ที่อยู่ / พิกัด Google Maps
  ];
  XLSX.utils.book_append_sheet(wb, wsOrders, 'รายการออเดอร์ทั้งหมด');

  // Sheet 2: สรุปยอดขายตามพนักงาน
  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 20 },
    { wch: 18 },
    { wch: 26 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'สรุปยอดขายแยกตามเซลล์');

  // Sheet 3: ภาพรวม KPI
  const wsKPI = XLSX.utils.json_to_sheet(kpiRow);
  wsKPI['!cols'] = [{ wch: 34 }, { wch: 25 }];
  XLSX.utils.book_append_sheet(wb, wsKPI, 'ภาพรวมสรุปผล');

  // File naming
  const monthSuffix = options.month && options.month !== 'all' ? `_ประจำเดือน_${options.month}` : '';
  const fileName = `รายงานยอดขายและออเดอร์${monthSuffix}_${getBangkokDateYmd()}.xlsx`;

  XLSX.writeFile(wb, fileName);
};

export const exportCheckInsToExcel = async (
  checkIns: StoreCheckIn[],
  options: ExcelExportOptions = {},
  customers: Customer[] = []
) => {
  const XLSX = await import('xlsx');
  let filtered = [...checkIns];

  if (options.month && options.month !== 'all') {
    filtered = filtered.filter((c) => getMonthKeyFromDate(c.createdAt) === options.month);
  }

  if (options.salespersonId && options.salespersonId !== 'all') {
    const targetId = options.salespersonId;
    const targetName = options.salespersonName?.trim().toLowerCase();
    filtered = filtered.filter((c) => {
      if (c.salespersonId && c.salespersonId === targetId) return true;
      if (targetName && String(c.salespersonName || '').trim().toLowerCase() === targetName) return true;
      return false;
    });
  }

  const resolveDistanceMeters = (c: StoreCheckIn): number | undefined => {
    if (c.distanceMeters !== undefined && c.distanceMeters !== null && !isNaN(Number(c.distanceMeters))) {
      return Math.round(Number(c.distanceMeters));
    }
    if (c.latitude && c.longitude && customers.length > 0) {
      const storeKey = String(c.storeName || c.customerName || '').trim().toLowerCase();
      const matchedCust = customers.find(
        (cust) =>
          (c.customerId && cust.id === c.customerId) ||
          (storeKey && String(cust.name || '').trim().toLowerCase() === storeKey)
      );
      if (matchedCust) {
        const coords = extractCustomerCoords(matchedCust);
        if (coords) {
          return calculateDistanceMeters(c.latitude, c.longitude, coords.lat, coords.lng);
        }
      }
    }
    return undefined;
  };

  const rows = filtered.map((c, idx) => {
    const d = c.createdAt ? parseDateRobust(c.createdAt) : new Date(NaN);
    const dateFormatted = !isNaN(d.getTime())
      ? d.toLocaleDateString('th-TH', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
      : c.timestampStr || '-';
    const timeFormatted = !isNaN(d.getTime())
      ? d.toLocaleTimeString('th-TH', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '-';

    const distMeters = resolveDistanceMeters(c);

    return {
      'ลำดับ': idx + 1,
      'วันที่': dateFormatted,
      'เวลา': timeFormatted,
      'พนักงานขาย (เซลล์)': c.salespersonName || '-',
      'ชื่อร้านค้า/ลูกค้า': c.storeName || c.customerName || '-',
      'ระยะห่างจากจุดร้านค้า': distMeters !== undefined ? formatDistance(distMeters) : '-',
      'ระยะห่าง (เมตร)': distMeters !== undefined ? distMeters : '-',
      'เบอร์โทรศัพท์': c.customerPhone || '-',
      'ที่อยู่': c.address || '-',
      'พิกัด Google Maps': c.mapsUrl || '-',
      'หมายเหตุ': c.notes || '-'
    };
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 6 },  // ลำดับ
    { wch: 12 }, // วันที่
    { wch: 8 },  // เวลา
    { wch: 22 }, // พนักงานขาย
    { wch: 26 }, // ชื่อร้านค้า
    { wch: 20 }, // ระยะห่างจากจุดร้านค้า
    { wch: 16 }, // ระยะห่าง (เมตร)
    { wch: 14 }, // เบอร์โทร
    { wch: 30 }, // ที่อยู่
    { wch: 30 }, // พิกัด Google Maps
    { wch: 25 }, // หมายเหตุ
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'รายการเช็คอินทั้งหมด');

  const monthSuffix = options.month && options.month !== 'all' ? `_ประจำเดือน_${options.month}` : '';
  const fileName = `รายงานการเข้าเยี่ยมเช็คอิน${monthSuffix}_${getBangkokDateYmd()}.xlsx`;

  XLSX.writeFile(wb, fileName);
};

export const exportExpensesToExcel = async (
  expenses: import('../types').Expense[],
  options: ExcelExportOptions = {}
) => {
  const XLSX = await import('xlsx');
  const {
    buildSalesDailyCombinedSummary,
    computeMileageDistance,
    hasMileageData,
    isSalesExpenseBillRecord,
  } = await import('../utils/salesMileageUtils');

  let filtered = [...expenses];

  if (options.month && options.month !== 'all') {
    filtered = filtered.filter((e) => getMonthKeyFromDate(e.date) === options.month);
  }

  const wb = XLSX.utils.book_new();

  // Sheet 1: Combined Daily Summary (Mileage + Expenses per salesperson per day)
  const combined = buildSalesDailyCombinedSummary(filtered);
  const combinedRows: Record<string, string | number>[] = combined.map((row, idx) => ({
    'ลำดับ': idx + 1,
    'วันที่': row.date,
    'พนักงานขาย (เซลล์)': row.salespersonName,
    'ไมล์ไป (กม.)': row.startMileage !== undefined ? row.startMileage : '-',
    'ไมล์กลับ (กม.)': row.endMileage !== undefined ? row.endMileage : '-',
    'ระยะทางรวม (กม.)': row.distanceKm > 0 ? row.distanceKm : 0,
    'ค่าน้ำมัน (บาท)': row.fuelAmount,
    'ค่าทางด่วน (บาท)': row.tollAmount,
    'ค่าจอดรถ (บาท)': row.parkingAmount,
    'ค่าผ่านทาง (บาท)': row.passFeeAmount,
    'ค่าอาหาร (บาท)': row.foodAmount,
    'ค่าที่พัก (บาท)': row.lodgingAmount,
    'ค่าใช้จ่ายอื่นๆ (บาท)': row.otherAmount,
    'รวมค่าใช้จ่าย (บาท)': row.totalExpenseAmount,
    'หมายเหตุ': row.notes.join(' | ') || '-',
  }));

  if (combinedRows.length > 0) {
    combinedRows.push({
      'ลำดับ': '',
      'วันที่': 'รวมทั้งหมด',
      'พนักงานขาย (เซลล์)': `${combined.length} รายการวัน`,
      'ไมล์ไป (กม.)': '',
      'ไมล์กลับ (กม.)': '',
      'ระยะทางรวม (กม.)': Math.round(combined.reduce((s, r) => s + r.distanceKm, 0) * 100) / 100,
      'ค่าน้ำมัน (บาท)': combined.reduce((s, r) => s + r.fuelAmount, 0),
      'ค่าทางด่วน (บาท)': combined.reduce((s, r) => s + r.tollAmount, 0),
      'ค่าจอดรถ (บาท)': combined.reduce((s, r) => s + r.parkingAmount, 0),
      'ค่าผ่านทาง (บาท)': combined.reduce((s, r) => s + r.passFeeAmount, 0),
      'ค่าอาหาร (บาท)': combined.reduce((s, r) => s + r.foodAmount, 0),
      'ค่าที่พัก (บาท)': combined.reduce((s, r) => s + r.lodgingAmount, 0),
      'ค่าใช้จ่ายอื่นๆ (บาท)': combined.reduce((s, r) => s + r.otherAmount, 0),
      'รวมค่าใช้จ่าย (บาท)': combined.reduce((s, r) => s + r.totalExpenseAmount, 0),
      'หมายเหตุ': '',
    });
  }

  const wsCombined = XLSX.utils.json_to_sheet(
    combinedRows.length > 0
      ? combinedRows
      : [{ 'หมายเหตุ': 'ไม่พบข้อมูลเลขไมล์หรือค่าใช้จ่ายในช่วงเวลาที่เลือก' }]
  );
  wsCombined['!cols'] = [
    { wch: 7 },
    { wch: 13 },
    { wch: 22 },
    { wch: 13 },
    { wch: 13 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 15 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 17 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCombined, 'สรุปรายวัน (ไมล์+ค่าใช้จ่าย)');

  // Sheet 2: Detailed Daily Mileage Logs
  const mileageRecords = filtered
    .filter((e) => hasMileageData(e))
    .sort((a, b) => b.date.localeCompare(a.date));
  const mileageRows: Record<string, string | number>[] = mileageRecords.map((e, idx) => {
    const dist =
      e.distance !== undefined ? e.distance : computeMileageDistance(e.startMileage, e.endMileage);
    return {
      'ลำดับ': idx + 1,
      'วันที่': e.date,
      'พนักงานขาย (เซลล์)': e.salespersonName,
      'ไมล์ไป (กม.)': e.startMileage !== undefined ? e.startMileage : '-',
      'ไมล์กลับ (กม.)': e.endMileage !== undefined ? e.endMileage : '-',
      'ระยะทาง (กม.)': dist !== undefined ? dist : 0,
      'สถานะ': e.endMileage !== undefined ? 'ปิดรอบแล้ว' : 'กำลังออกงาน',
      'หมายเหตุ': e.note || '-',
      'วันเวลาที่บันทึก': new Date(e.createdAt).toLocaleString('th-TH'),
    };
  });
  const wsMileage = XLSX.utils.json_to_sheet(
    mileageRows.length > 0 ? mileageRows : [{ 'หมายเหตุ': 'ยังไม่มีรายการบันทึกเลขไมล์' }]
  );
  wsMileage['!cols'] = [
    { wch: 7 },
    { wch: 13 },
    { wch: 22 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 26 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMileage, 'บันทึกเลขไมล์รายวัน');

  // Sheet 3: Detailed Daily Expense Bills
  const expenseBills = filtered
    .filter((e) => isSalesExpenseBillRecord(e))
    .sort((a, b) => b.date.localeCompare(a.date));
  const billRows: Record<string, string | number>[] = expenseBills.map((e, idx) => ({
    'ลำดับ': idx + 1,
    'วันที่ใช้จ่าย': e.date,
    'พนักงานขาย (เซลล์)': e.salespersonName,
    'ประเภทค่าใช้จ่าย': e.expenseType,
    'จำนวนเงิน (บาท)': e.amount,
    'หมายเหตุ': e.note || '-',
    'วันเวลาที่บันทึก': new Date(e.createdAt).toLocaleString('th-TH'),
  }));
  const wsBills = XLSX.utils.json_to_sheet(
    billRows.length > 0 ? billRows : [{ 'หมายเหตุ': 'ยังไม่มีรายการค่าใช้จ่าย' }]
  );
  wsBills['!cols'] = [
    { wch: 7 },
    { wch: 14 },
    { wch: 22 },
    { wch: 18 },
    { wch: 16 },
    { wch: 28 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsBills, 'รายการค่าใช้จ่ายรายวัน');

  const monthSuffix = options.month && options.month !== 'all' ? `_ประจำเดือน_${options.month}` : '';
  const fileName = `รายงานสรุปเลขไมล์และค่าใช้จ่าย${monthSuffix}_${getBangkokDateYmd()}.xlsx`;

  XLSX.writeFile(wb, fileName);
};

