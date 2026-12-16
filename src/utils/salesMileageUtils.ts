import type { Expense } from '../types';

export const SALES_MILEAGE_RECORD_TYPE = 'บันทึกเลขไมล์';

export const SALES_EXPENSE_CATEGORIES = [
  'ค่าน้ำมัน',
  'ค่าทางด่วน',
  'ค่าจอดรถ',
  'ค่าผ่านทาง',
  'ค่าอาหาร',
  'ค่าที่พัก',
  'ค่าใช้จ่ายอื่นๆ',
] as const;

export type SalesExpenseCategory = (typeof SALES_EXPENSE_CATEGORIES)[number];

/** True when the record is a dedicated Sales Mileage log (amount = 0) */
export function isSalesMileageRecord(exp: Pick<Expense, 'expenseType'>): boolean {
  return String(exp?.expenseType || '').trim() === SALES_MILEAGE_RECORD_TYPE;
}

/** True when the record is an actual Sales Expense bill (excludes dedicated mileage-only logs) */
export function isSalesExpenseBillRecord(exp: Pick<Expense, 'expenseType'>): boolean {
  return !isSalesMileageRecord(exp);
}

/** True when the record carries odometer data (dedicated mileage log OR legacy expense with mileage) */
export function hasMileageData(
  exp: Pick<Expense, 'expenseType' | 'startMileage' | 'endMileage' | 'distance'>
): boolean {
  if (isSalesMileageRecord(exp)) return true;
  return (
    exp.startMileage !== undefined ||
    exp.endMileage !== undefined ||
    (exp.distance !== undefined && exp.distance > 0)
  );
}

export function computeMileageDistance(
  startMileage?: number,
  endMileage?: number
): number | undefined {
  if (
    typeof startMileage === 'number' &&
    typeof endMileage === 'number' &&
    Number.isFinite(startMileage) &&
    Number.isFinite(endMileage) &&
    endMileage >= startMileage
  ) {
    return Math.round((endMileage - startMileage) * 100) / 100;
  }
  return undefined;
}

export interface SalesDailyCombinedSummaryRow {
  key: string;
  date: string;
  salespersonId: string;
  salespersonName: string;
  startMileage?: number;
  endMileage?: number;
  distanceKm: number;
  fuelAmount: number;
  tollAmount: number;
  parkingAmount: number;
  passFeeAmount: number;
  foodAmount: number;
  lodgingAmount: number;
  otherAmount: number;
  totalExpenseAmount: number;
  billCount: number;
  notes: string[];
}

/**
 * Joins daily Sales Mileage records and daily Sales Expense bills by (date + salesperson)
 * so accounting & managers see mileage distance alongside every daily expense category in one row.
 */
export function buildSalesDailyCombinedSummary(records: Expense[]): SalesDailyCombinedSummaryRow[] {
  const byKey = new Map<string, SalesDailyCombinedSummaryRow>();

  for (const rec of records) {
    const dateStr = String(rec.date || '').slice(0, 10);
    if (!dateStr) continue;
    const spId = String(rec.salespersonId || '').trim();
    const spName = String(rec.salespersonName || '').trim() || 'ไม่ระบุชื่อ';
    const personKey = (spId || spName).toLowerCase();
    const rowKey = `${dateStr}::${personKey}`;

    let row = byKey.get(rowKey);
    if (!row) {
      row = {
        key: rowKey,
        date: dateStr,
        salespersonId: spId,
        salespersonName: spName,
        startMileage: undefined,
        endMileage: undefined,
        distanceKm: 0,
        fuelAmount: 0,
        tollAmount: 0,
        parkingAmount: 0,
        passFeeAmount: 0,
        foodAmount: 0,
        lodgingAmount: 0,
        otherAmount: 0,
        totalExpenseAmount: 0,
        billCount: 0,
        notes: [],
      };
      byKey.set(rowKey, row);
    }

    // Aggregate mileage (supports both dedicated mileage logs and legacy records with mileage)
    if (typeof rec.startMileage === 'number' && Number.isFinite(rec.startMileage)) {
      row.startMileage =
        row.startMileage === undefined
          ? rec.startMileage
          : Math.min(row.startMileage, rec.startMileage);
    }
    if (typeof rec.endMileage === 'number' && Number.isFinite(rec.endMileage)) {
      row.endMileage =
        row.endMileage === undefined ? rec.endMileage : Math.max(row.endMileage, rec.endMileage);
    }
    if (typeof rec.distance === 'number' && Number.isFinite(rec.distance) && rec.distance > 0) {
      // If a dedicated mileage record exists, prefer summing valid distances or recomputing from min/max below
      row.distanceKm = Math.round((row.distanceKm + rec.distance) * 100) / 100;
    }

    // Aggregate monetary expenses (exclude dedicated 0-baht mileage records)
    if (isSalesExpenseBillRecord(rec)) {
      const amt = Number(rec.amount || 0);
      if (Number.isFinite(amt) && amt > 0) {
        row.totalExpenseAmount = Math.round((row.totalExpenseAmount + amt) * 100) / 100;
        const cat = String(rec.expenseType || '').trim();
        if (cat === 'ค่าน้ำมัน') row.fuelAmount += amt;
        else if (cat === 'ค่าทางด่วน') row.tollAmount += amt;
        else if (cat === 'ค่าจอดรถ') row.parkingAmount += amt;
        else if (cat === 'ค่าผ่านทาง') row.passFeeAmount += amt;
        else if (cat === 'ค่าอาหาร') row.foodAmount += amt;
        else if (cat === 'ค่าที่พัก') row.lodgingAmount += amt;
        else row.otherAmount += amt;
      }
      row.billCount += 1;
    }

    const cleanNote = String(rec.note || '').trim();
    if (cleanNote && !row.notes.includes(cleanNote)) {
      row.notes.push(cleanNote);
    }
  }

  // Reconcile distance when start & end exist but distance was 0
  const result = Array.from(byKey.values()).map((row) => {
    if (
      row.distanceKm === 0 &&
      row.startMileage !== undefined &&
      row.endMileage !== undefined &&
      row.endMileage >= row.startMileage
    ) {
      return {
        ...row,
        distanceKm: Math.round((row.endMileage - row.startMileage) * 100) / 100,
      };
    }
    return row;
  });

  return result.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return a.salespersonName.localeCompare(b.salespersonName, 'th');
  });
}

export function formatThaiDateLabel(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = [
    'ม.ค.',
    'ก.พ.',
    'มี.ค.',
    'เม.ย.',
    'พ.ค.',
    'มิ.ย.',
    'ก.ค.',
    'ส.ค.',
    'ก.ย.',
    'ต.ค.',
    'พ.ย.',
    'ธ.ค.',
  ];
  return `${d} ${months[(m - 1) % 12]} ${y + 543}`;
}
