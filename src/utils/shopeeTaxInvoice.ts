/**
 * Shopee Tax Invoice (ใบกำกับภาษี Shopee) Parser, Normalizer, Local Cache & Copy Formatter
 *
 * Supports Shopee Seller Centre order exports (.csv UTF-8/TIS-620 with multiline quoted fields,
 * as well as .xlsx / .xls workbooks).
 *
 * Handles real-world Shopee quirks:
 * - Duplicate column header names ("เขต/อำเภอ", "จังหวัด", "รหัสไปรษณีย์") appearing in both
 *   the shipping address section and the tax invoice section (resolved strictly by index after
 *   "ผู้ซื้อร้องขอใบกำกับภาษี").
 * - Embedded newlines and leading/trailing spaces inside "ชื่อ" (company/customer name).
 * - Preserving leading zeros on 13-digit Tax IDs ("01055..."), branch codes ("00000"), and phones.
 * - Multi-SKU orders repeating across multiple rows (aggregated into 1 record per orderNumber).
 */

export interface ShopeeTaxInvoiceItem {
  sku: string;
  productName: string;
  variation: string;
  quantity: number;
  unitPrice: number;
  netPrice: number;
}

export interface ShopeeTaxInvoiceRecord {
  orderNumber: string; // Normalized uppercase order ID (match key with BigSeller)
  orderStatus: string;
  buyerUsername: string;
  orderDate: string;
  paidTime: string;
  paymentMethod: string;

  taxType: 'Company' | 'Personal' | string;
  invoiceName: string;
  branchType: string;
  branchName: string;
  branchCode: string;

  fullTaxAddress: string;
  addressDetail: string;
  subDistrict: string;
  district: string;
  province: string;
  postalCode: string;

  taxId: string; // 13-digit string, leading zero preserved
  taxPhone: string;
  recipientPhone: string; // Fallback shipping phone normalized 0xx...
  recipientName: string;
  email: string;

  buyerNote: string;
  sellerNote: string; // Often contains internal invoice ref e.g. IV6902945

  buyerPaidProductAmount: number;
  buyerPaidShipping: number;
  grandTotalAmount: number;
  shopeeDiscount: number;
  sellerVoucher: number;
  shopeeVoucher: number;
  coinsDiscount: number;

  items: ShopeeTaxInvoiceItem[];

  uploadedAt: string;
  sourceFileName: string;
  sheetsRowIndex?: number;
}

export interface ShopeeTaxInvoiceParseResult {
  records: ShopeeTaxInvoiceRecord[];
  totalOrderRowsScanned: number;
  totalUniqueOrdersScanned: number;
  taxInvoiceOrderCount: number;
  fileName: string;
  formatLabel: string;
}

export const LOCAL_SHOPEE_TAX_INVOICES_STORAGE_KEY = 'iora_online_tax_invoices_v1';

export function normalizeShopeeOrderNumber(orderNo?: string | null): string {
  return String(orderNo ?? '')
    .replace(/^'+/, '')
    .trim()
    .toUpperCase();
}

export function cleanMultilineText(val?: unknown): string {
  return String(val ?? '')
    .replace(/^'+/, '')
    .replace(/\r\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeShopeePhone(val?: unknown): string {
  const raw = cleanMultilineText(val);
  if (!raw) return '';
  if (/^\*+$/.test(raw)) return raw;

  // Handle plain digits with 66 Thailand country code (e.g. 66819091009 -> 0819091009)
  const digitsOnly = raw.replace(/[^0-9]/g, '');
  if (/^66\d{8,9}$/.test(digitsOnly) && !/[\/,]/.test(raw)) {
    return `0${digitsOnly.slice(2)}`;
  }
  if (/^[1-9]\d{8}$/.test(digitsOnly) && raw === digitsOnly) {
    // Missing leading zero on 9-digit mobile/landline when re-saved in Excel
    return `0${digitsOnly}`;
  }
  return raw;
}

export function normalizeThaiTaxId(val?: unknown): string {
  const raw = cleanMultilineText(val);
  if (!raw) return '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 13) return digits;
  // Safeguard: if Excel dropped the leading '0' of a 13-digit Thai Tax ID (e.g. 01055... -> 1055...)
  if (digits.length === 12) return `0${digits}`;
  return digits || raw;
}

export function normalizeBranchCode(val?: unknown): string {
  const raw = cleanMultilineText(val);
  if (!raw) return '';
  // Preserve leading zeros if numeric 1-5 digits
  if (/^\d{1,5}$/.test(raw)) {
    return raw.padStart(5, '0');
  }
  return raw;
}

export function parseMoneyNumber(val?: unknown): number {
  const cleaned = String(val ?? '')
    .replace(/^'+/, '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * RFC-4180 compliant CSV parser that properly handles quoted multiline fields
 * (e.g. " บริษัท \nโลกัสอีแอนด์ซีจำกัด") and escaped double quotes ("").
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell);
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell);
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell);
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  // Filter out trailing completely empty rows
  return rows.filter((row) => row.some((cell) => String(cell || '').trim() !== ''));
}

function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encodingLabel: string } {
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const utf8Text = utf8Decoder.decode(buffer);
  const replacementCount = (utf8Text.match(/\uFFFD/g) || []).length;
  if (replacementCount === 0) {
    return { text: utf8Text, encodingLabel: 'CSV (UTF-8)' };
  }
  try {
    const thaiDecoder = new TextDecoder('windows-874', { fatal: false });
    return { text: thaiDecoder.decode(buffer), encodingLabel: 'CSV (Windows-874)' };
  } catch {
    return { text: utf8Text, encodingLabel: 'CSV (UTF-8)' };
  }
}

function normalizeHeader(h: string): string {
  return String(h ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function findColumnIndex(
  headers: string[],
  matchers: Array<string | ((h: string) => boolean)>,
  fromIndex = 0
): number {
  for (const matcher of matchers) {
    for (let i = fromIndex; i < headers.length; i++) {
      const h = headers[i];
      if (typeof matcher === 'string') {
        if (h === matcher.toLowerCase()) return i;
      } else if (matcher(h)) {
        return i;
      }
    }
  }
  return -1;
}

function isTruthyTaxRequest(val: string): boolean {
  const v = val.trim().toLowerCase();
  return v === 'yes' || v === 'true' || v === '1' || v === 'y' || v === 'ใช่' || v === 'ขอ';
}

function buildFullAddressFallback(parts: {
  addressDetail: string;
  subDistrict: string;
  district: string;
  province: string;
  postalCode: string;
}): string {
  return [
    parts.addressDetail,
    parts.subDistrict,
    parts.district,
    parts.province,
    parts.postalCode,
  ]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
}

export function parseShopeeTaxInvoiceMatrix(
  matrix: string[][],
  sourceFileName: string,
  formatLabel: string
): ShopeeTaxInvoiceParseResult {
  if (!matrix || matrix.length <= 1) {
    return {
      records: [],
      totalOrderRowsScanned: 0,
      totalUniqueOrdersScanned: 0,
      taxInvoiceOrderCount: 0,
      fileName: sourceFileName,
      formatLabel,
    };
  }

  // Locate header row (normally row 0, but scan first 5 rows in case of summary banner)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, matrix.length); i++) {
    const normalized = matrix[i].map(normalizeHeader);
    if (
      normalized.some(
        (h) =>
          h === 'หมายเลขคำสั่งซื้อ' ||
          h === 'order id' ||
          h.includes('ผู้ซื้อร้องขอใบกำกับภาษี') ||
          h.includes('หมายเลขประจำตัวผู้เสียภาษี')
      )
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = matrix[headerRowIdx].map(normalizeHeader);

  const idxOrderNumber = findColumnIndex(headers, [
    'หมายเลขคำสั่งซื้อ',
    'order id',
    (h) => h.includes('หมายเลขคำสั่งซื้อ'),
  ]);

  if (idxOrderNumber < 0) {
    throw new Error(
      'ไม่พบคอลัมน์ "หมายเลขคำสั่งซื้อ" ในไฟล์ กรุณาใช้ไฟล์ส่งออกคำสั่งซื้อจาก Shopee Seller Centre (.csv / .xlsx)'
    );
  }

  // Find the start of the Tax Invoice section to disambiguate duplicate address headers
  const idxTaxRequest = findColumnIndex(headers, [
    'ผู้ซื้อร้องขอใบกำกับภาษี',
    'buyer requested tax invoice',
    (h) => h.includes('ร้องขอใบกำกับภาษี') || h.includes('ขอใบกำกับภาษี'),
  ]);

  const idxFullTaxAddressAny = findColumnIndex(headers, [
    'ที่อยู่สำหรับออกใบกำกับภาษีแบบเต็มรูป',
    (h) => h.includes('ที่อยู่สำหรับออกใบกำกับภาษี') || h.includes('tax invoice address'),
  ]);

  const idxTaxIdAny = findColumnIndex(headers, [
    'หมายเลขประจำตัวผู้เสียภาษี',
    'tax id',
    (h) => h.includes('ประจำตัวผู้เสียภาษี'),
  ]);

  if (idxTaxRequest < 0 && idxFullTaxAddressAny < 0 && idxTaxIdAny < 0) {
    throw new Error(
      'ไม่พบคอลัมน์ข้อมูลใบกำกับภาษีในไฟล์นี้ (เช่น "ผู้ซื้อร้องขอใบกำกับภาษี" หรือ "หมายเลขประจำตัวผู้เสียภาษี") กรุณาดาวน์โหลดไฟล์คำสั่งซื้อแบบเต็มจาก Shopee'
    );
  }

  const taxSectionStart =
    idxTaxRequest >= 0
      ? idxTaxRequest
      : Math.max(0, Math.min(idxFullTaxAddressAny >= 0 ? idxFullTaxAddressAny : 999, idxTaxIdAny >= 0 ? idxTaxIdAny : 999) - 5);

  // Order & Product columns (before tax section)
  const idxOrderStatus = findColumnIndex(headers, ['สถานะการสั่งซื้อ', 'order status']);
  const idxBuyerUsername = findColumnIndex(headers, ['ชื่อผู้ใช้ (ผู้ซื้อ)', 'username (buyer)']);
  const idxOrderDate = findColumnIndex(headers, ['วันที่ทำการสั่งซื้อ', 'order creation date']);
  const idxPaidTime = findColumnIndex(headers, ['เวลาการชำระสินค้า', 'order paid time']);
  const idxPaymentMethod = findColumnIndex(headers, ['ช่องทางการชำระเงิน', 'payment method']);

  const idxParentSku = findColumnIndex(headers, ['เลขอ้างอิง parent sku', 'parent sku reference no.']);
  const idxSku = findColumnIndex(headers, [
    'เลขอ้างอิง sku (sku reference no.)',
    'sku reference no.',
    (h) => h.includes('sku reference'),
  ]);
  const idxProductName = findColumnIndex(headers, ['ชื่อสินค้า', 'product name']);
  const idxVariation = findColumnIndex(headers, ['ชื่อตัวเลือก', 'variation name']);
  const idxOriginalPrice = findColumnIndex(headers, ['ราคาตั้งต้น', 'original price']);
  const idxDealPrice = findColumnIndex(headers, ['ราคาขาย', 'deal price']);
  const idxQuantity = findColumnIndex(headers, ['จำนวน', 'quantity']);
  const idxNetPrice = findColumnIndex(headers, ['ราคาขายสุทธิ', 'product subtotal']);

  const idxShopeeDiscount = findColumnIndex(headers, ['ส่วนลดจาก shopee', 'shopee rebate']);
  const idxSellerVoucher = findColumnIndex(headers, ['โค้ดส่วนลดชำระโดยผู้ขาย', 'voucher absorbed by seller']);
  const idxShopeeVoucher = findColumnIndex(headers, [
    (h) => h.startsWith('โค้ดส่วนลดชำระโดย shopee'),
    'voucher absorbed by shopee',
  ]);
  const idxCoinsDiscount = findColumnIndex(headers, ['ส่วนลดจากการใช้เหรียญ', 'shopee coins offset']);
  const idxBuyerPaidProduct = findColumnIndex(headers, [
    'ราคาสินค้าที่ชำระโดยผู้ซื้อ (thb)',
    (h) => h.includes('ราคาสินค้าที่ชำระโดยผู้ซื้อ'),
    'total amount',
  ]);
  const idxBuyerPaidShipping = findColumnIndex(headers, [
    'ค่าจัดส่งที่ชำระโดยผู้ซื้อ',
    'shipping fee paid by buyer',
  ]);
  const idxGrandTotal = findColumnIndex(headers, ['จำนวนเงินทั้งหมด', 'grand total']);

  const idxRecipientName = findColumnIndex(headers, ['ชื่อผู้รับ', 'receiver name']);
  const idxRecipientPhone = findColumnIndex(headers, ['หมายเลขโทรศัพท์', 'phone number']);
  const idxBuyerNote = findColumnIndex(headers, ['หมายเหตุจากผู้ซื้อ', 'remark from buyer']);
  const idxSellerNote = findColumnIndex(headers, ['บันทึก', 'note']);

  // Tax Invoice columns (STRICTLY searched starting at taxSectionStart to avoid shipping duplicate headers!)
  const idxTaxType = findColumnIndex(
    headers,
    ['ประเภทใบกำกับภาษี', (h) => h.includes('ประเภทใบกำกับภาษี'), 'tax invoice type'],
    taxSectionStart
  );
  const idxInvoiceName = findColumnIndex(
    headers,
    ['ชื่อ', 'name', (h) => h === 'ชื่อผู้ขอใบกำกับภาษี' || h === 'ชื่อบริษัท/ผู้ซื้อ'],
    taxSectionStart
  );
  const idxBranchType = findColumnIndex(
    headers,
    ['ประเภทสาขา', (h) => h.includes('ประเภทสาขา'), 'branch type'],
    taxSectionStart
  );
  const idxBranchName = findColumnIndex(
    headers,
    ['ชื่อสาขา', (h) => h.includes('ชื่อสาขา'), 'branch name'],
    taxSectionStart
  );
  const idxBranchCode = findColumnIndex(
    headers,
    ['รหัสประจำสาขา', 'รหัสสาขา', (h) => h.includes('รหัส') && h.includes('สาขา'), 'branch code'],
    taxSectionStart
  );
  const idxFullTaxAddress = findColumnIndex(
    headers,
    [
      'ที่อยู่สำหรับออกใบกำกับภาษีแบบเต็มรูป',
      (h) => h.includes('ที่อยู่สำหรับออกใบกำกับภาษี'),
      'full tax address',
    ],
    taxSectionStart
  );
  const idxAddressDetail = findColumnIndex(
    headers,
    ['รายละเอียดที่อยู่', (h) => h.includes('รายละเอียดที่อยู่'), 'address detail'],
    taxSectionStart
  );
  const idxSubDistrict = findColumnIndex(
    headers,
    ['แขวง/ตำบล', 'ตำบล/แขวง', (h) => h.includes('แขวง') || h.includes('ตำบล')],
    taxSectionStart
  );
  const idxTaxDistrict = findColumnIndex(
    headers,
    ['เขต/อำเภอ', 'อำเภอ/เขต', (h) => h.includes('เขต') || h.includes('อำเภอ')],
    taxSectionStart
  );
  const idxTaxProvince = findColumnIndex(
    headers,
    ['จังหวัด', (h) => h.includes('จังหวัด')],
    taxSectionStart
  );
  const idxTaxPostalCode = findColumnIndex(
    headers,
    ['รหัสไปรษณีย์', (h) => h.includes('รหัสไปรษณีย์')],
    taxSectionStart
  );
  const idxTaxId = findColumnIndex(
    headers,
    ['หมายเลขประจำตัวผู้เสียภาษี', (h) => h.includes('ประจำตัวผู้เสียภาษี'), 'tax id'],
    taxSectionStart
  );
  const idxTaxPhone = findColumnIndex(
    headers,
    ['หมายเลขโทรศัพท์สำหรับออกใบกำกับภาษี', (h) => h.includes('โทรศัพท์') && h.includes('ใบกำกับภาษี')],
    taxSectionStart
  );
  const idxTaxEmail = findColumnIndex(
    headers,
    ['อีเมลสำหรับรับใบกำกับภาษี', (h) => h.includes('อีเมล') && h.includes('ใบกำกับภาษี'), 'email'],
    taxSectionStart
  );

  const getCell = (row: string[], idx: number): string => (idx >= 0 && idx < row.length ? String(row[idx] ?? '') : '');

  const nowIso = new Date().toISOString();
  const allUniqueOrders = new Set<string>();
  const taxRecordMap = new Map<string, ShopeeTaxInvoiceRecord>();
  let totalOrderRowsScanned = 0;

  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (!row || row.length === 0) continue;

    const orderNumber = normalizeShopeeOrderNumber(getCell(row, idxOrderNumber));
    if (!orderNumber) continue;

    totalOrderRowsScanned++;
    allUniqueOrders.add(orderNumber);

    const taxRequestFlag = cleanMultilineText(getCell(row, idxTaxRequest));
    const taxId = normalizeThaiTaxId(getCell(row, idxTaxId));
    const fullTaxAddressRaw = cleanMultilineText(getCell(row, idxFullTaxAddress));
    const invoiceNameRaw = cleanMultilineText(getCell(row, idxInvoiceName));

    const requestsTaxInvoice =
      isTruthyTaxRequest(taxRequestFlag) || Boolean(taxId) || Boolean(fullTaxAddressRaw);

    if (!requestsTaxInvoice) continue;

    const sku = cleanMultilineText(getCell(row, idxSku)) || cleanMultilineText(getCell(row, idxParentSku));
    const productName = cleanMultilineText(getCell(row, idxProductName));
    const variation = cleanMultilineText(getCell(row, idxVariation));
    const quantity = Math.max(1, parseInt(cleanMultilineText(getCell(row, idxQuantity)).replace(/[^0-9]/g, ''), 10) || 1);
    const dealPrice = parseMoneyNumber(getCell(row, idxDealPrice));
    const originalPrice = parseMoneyNumber(getCell(row, idxOriginalPrice));
    const unitPrice = dealPrice > 0 ? dealPrice : originalPrice;
    const netPrice = parseMoneyNumber(getCell(row, idxNetPrice)) || unitPrice * quantity;

    const item: ShopeeTaxInvoiceItem = {
      sku,
      productName,
      variation,
      quantity,
      unitPrice,
      netPrice,
    };

    const existing = taxRecordMap.get(orderNumber);
    if (existing) {
      if (sku || productName) {
        existing.items.push(item);
      }
      // Fill any missing header fields if subsequent row has them
      if (!existing.invoiceName && invoiceNameRaw) existing.invoiceName = invoiceNameRaw;
      if (!existing.taxId && taxId) existing.taxId = taxId;
      if (!existing.fullTaxAddress && fullTaxAddressRaw) existing.fullTaxAddress = fullTaxAddressRaw;
      if (!existing.email) existing.email = cleanMultilineText(getCell(row, idxTaxEmail));
      if (!existing.taxPhone) existing.taxPhone = normalizeShopeePhone(getCell(row, idxTaxPhone));
      if (!existing.sellerNote) existing.sellerNote = cleanMultilineText(getCell(row, idxSellerNote));
      if (!existing.buyerNote) existing.buyerNote = cleanMultilineText(getCell(row, idxBuyerNote));
      continue;
    }

    const addressDetail = cleanMultilineText(getCell(row, idxAddressDetail));
    const subDistrict = cleanMultilineText(getCell(row, idxSubDistrict));
    const district = cleanMultilineText(getCell(row, idxTaxDistrict));
    const province = cleanMultilineText(getCell(row, idxTaxProvince));
    const postalCodeRaw = cleanMultilineText(getCell(row, idxTaxPostalCode));
    const postalCodeMatch = postalCodeRaw.match(/\b([1-9]\d{4})\b/);
    const postalCode = postalCodeMatch ? postalCodeMatch[1] : postalCodeRaw;

    const fullTaxAddress =
      fullTaxAddressRaw ||
      buildFullAddressFallback({
        addressDetail,
        subDistrict,
        district,
        province,
        postalCode,
      });

    const rawTaxType = cleanMultilineText(getCell(row, idxTaxType));
    const normalizedTaxType: ShopeeTaxInvoiceRecord['taxType'] =
      rawTaxType.toLowerCase() === 'company' || rawTaxType.includes('นิติบุคคล') || rawTaxType.includes('บริษัท')
        ? 'Company'
        : rawTaxType.toLowerCase() === 'personal' || rawTaxType.includes('บุคคล')
          ? 'Personal'
          : rawTaxType || (invoiceNameRaw.includes('บริษัท') || invoiceNameRaw.includes('ห้างหุ้นส่วน') ? 'Company' : 'Personal');

    const record: ShopeeTaxInvoiceRecord = {
      orderNumber,
      orderStatus: cleanMultilineText(getCell(row, idxOrderStatus)),
      buyerUsername: cleanMultilineText(getCell(row, idxBuyerUsername)),
      orderDate: cleanMultilineText(getCell(row, idxOrderDate)),
      paidTime: cleanMultilineText(getCell(row, idxPaidTime)),
      paymentMethod: cleanMultilineText(getCell(row, idxPaymentMethod)),

      taxType: normalizedTaxType,
      invoiceName: invoiceNameRaw,
      branchType: cleanMultilineText(getCell(row, idxBranchType)),
      branchName: cleanMultilineText(getCell(row, idxBranchName)),
      branchCode: normalizeBranchCode(getCell(row, idxBranchCode)),

      fullTaxAddress,
      addressDetail,
      subDistrict,
      district,
      province,
      postalCode,

      taxId,
      taxPhone: normalizeShopeePhone(getCell(row, idxTaxPhone)),
      recipientPhone: normalizeShopeePhone(getCell(row, idxRecipientPhone)),
      recipientName: cleanMultilineText(getCell(row, idxRecipientName)),
      email: cleanMultilineText(getCell(row, idxTaxEmail)),

      buyerNote: cleanMultilineText(getCell(row, idxBuyerNote)),
      sellerNote: cleanMultilineText(getCell(row, idxSellerNote)),

      buyerPaidProductAmount: parseMoneyNumber(getCell(row, idxBuyerPaidProduct)),
      buyerPaidShipping: parseMoneyNumber(getCell(row, idxBuyerPaidShipping)),
      grandTotalAmount: parseMoneyNumber(getCell(row, idxGrandTotal)),
      shopeeDiscount: parseMoneyNumber(getCell(row, idxShopeeDiscount)),
      sellerVoucher: parseMoneyNumber(getCell(row, idxSellerVoucher)),
      shopeeVoucher: parseMoneyNumber(getCell(row, idxShopeeVoucher)),
      coinsDiscount: parseMoneyNumber(getCell(row, idxCoinsDiscount)),

      items: sku || productName ? [item] : [],

      uploadedAt: nowIso,
      sourceFileName,
    };

    taxRecordMap.set(orderNumber, record);
  }

  const records = Array.from(taxRecordMap.values());
  return {
    records,
    totalOrderRowsScanned,
    totalUniqueOrdersScanned: allUniqueOrders.size,
    taxInvoiceOrderCount: records.length,
    fileName: sourceFileName,
    formatLabel,
  };
}

export async function parseShopeeTaxInvoiceBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ShopeeTaxInvoiceParseResult> {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'array', raw: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('ไม่พบชีทข้อมูลในไฟล์ Excel');
    }
    const worksheet = workbook.Sheets[firstSheetName];
    const matrix = XLSX.utils.sheet_to_json<any[]>(worksheet, {
      header: 1,
      defval: '',
      raw: false,
    }) as string[][];

    return parseShopeeTaxInvoiceMatrix(
      matrix.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : [])),
      fileName,
      lower.endsWith('.xlsx') ? 'Excel (.xlsx)' : 'Excel (.xls)'
    );
  }

  const { text, encodingLabel } = decodeCsvBuffer(buffer);
  const matrix = parseCsvMatrix(text);
  return parseShopeeTaxInvoiceMatrix(matrix, fileName, encodingLabel);
}

export async function parseShopeeTaxInvoiceFile(file: File): Promise<ShopeeTaxInvoiceParseResult> {
  const buffer = await file.arrayBuffer();
  return parseShopeeTaxInvoiceBuffer(buffer, file.name);
}

export function loadLocalShopeeTaxInvoices(): ShopeeTaxInvoiceRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_SHOPEE_TAX_INVOICES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalShopeeTaxInvoices(records: ShopeeTaxInvoiceRecord[]): void {
  try {
    localStorage.setItem(LOCAL_SHOPEE_TAX_INVOICES_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota errors
  }
}

export function mergeShopeeTaxInvoices(
  existing: ShopeeTaxInvoiceRecord[],
  incoming: ShopeeTaxInvoiceRecord[]
): ShopeeTaxInvoiceRecord[] {
  const map = new Map<string, ShopeeTaxInvoiceRecord>();
  for (const rec of existing) {
    const key = normalizeShopeeOrderNumber(rec.orderNumber);
    if (!key) continue;
    map.set(key, { ...rec, orderNumber: key });
  }
  for (const rec of incoming) {
    const key = normalizeShopeeOrderNumber(rec.orderNumber);
    if (!key) continue;
    const prev = map.get(key);
    map.set(key, {
      ...rec,
      orderNumber: key,
      sheetsRowIndex: rec.sheetsRowIndex ?? prev?.sheetsRowIndex,
    });
  }
  return Array.from(map.values()).sort((a, b) =>
    (b.orderDate || b.uploadedAt || '').localeCompare(a.orderDate || a.uploadedAt || '')
  );
}

export function getShopeeTaxTypeLabelThai(taxType: string): string {
  const lower = String(taxType || '').toLowerCase();
  if (lower === 'company' || lower.includes('นิติบุคคล')) return 'นิติบุคคล (Company)';
  if (lower === 'personal' || lower.includes('บุคคล')) return 'บุคคลธรรมดา (Personal)';
  return taxType || 'ไม่ระบุประเภท';
}

export function getShopeeTaxBranchDisplay(rec: ShopeeTaxInvoiceRecord): string {
  const isPersonal = String(rec.taxType || '').toLowerCase() === 'personal';
  const branchType = rec.branchType.trim();
  const branchName = rec.branchName.trim();
  const branchCode = rec.branchCode.trim();

  if (isPersonal && !branchName && !branchCode) {
    return 'บุคคลธรรมดา';
  }
  if (branchType.includes('สำนักงานใหญ่') || branchCode === '00000') {
    return `สำนักงานใหญ่ (${branchCode || '00000'})`;
  }
  if (branchName || branchCode) {
    const parts = [branchType || 'สาขาย่อย', branchName, branchCode ? `รหัส ${branchCode}` : ''].filter(Boolean);
    return parts.join(' · ');
  }
  return branchType || '-';
}

export function formatThaiTaxIdReadable(taxId: string): string {
  const digits = String(taxId || '').replace(/[^0-9]/g, '');
  if (digits.length !== 13) return taxId || '-';
  return `${digits.slice(0, 1)}-${digits.slice(1, 5)}-${digits.slice(5, 10)}-${digits.slice(10, 12)}-${digits.slice(12, 13)}`;
}

export function formatShopeeTaxInvoiceCopyAll(rec: ShopeeTaxInvoiceRecord): string {
  const phoneDisplay = rec.taxPhone || (rec.recipientPhone ? `${rec.recipientPhone} (เบอร์ผู้รับ)` : '-');
  const lines: string[] = [
    `=== ข้อมูลออกใบกำกับภาษี (Shopee) ===`,
    `เลขที่คำสั่งซื้อ: ${rec.orderNumber}`,
    `ประเภท: ${getShopeeTaxTypeLabelThai(rec.taxType)}`,
    `ชื่อ/บริษัท: ${rec.invoiceName || '-'}`,
    `เลขประจำตัวผู้เสียภาษี: ${rec.taxId || '-'}`,
    `สาขา: ${getShopeeTaxBranchDisplay(rec)}`,
    `ที่อยู่ใบกำกับภาษี: ${rec.fullTaxAddress || '-'}`,
    `เบอร์โทร: ${phoneDisplay}`,
    `อีเมลรับใบกำกับภาษี: ${rec.email || '-'}`,
  ];

  if (rec.sellerNote) {
    lines.push(`บันทึกผู้ขาย / เลขอ้างอิง: ${rec.sellerNote}`);
  }
  if (rec.buyerNote) {
    lines.push(`หมายเหตุผู้ซื้อ: ${rec.buyerNote}`);
  }

  if (rec.items.length > 0) {
    lines.push('');
    lines.push('รายการสินค้า:');
    rec.items.forEach((it, idx) => {
      const varLabel = it.variation ? ` (${it.variation})` : '';
      lines.push(
        `${idx + 1}. [${it.sku || '-'}] ${it.productName}${varLabel} x${it.quantity} = ${it.netPrice.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท`
      );
    });
  }

  if (rec.grandTotalAmount > 0 || rec.buyerPaidProductAmount > 0) {
    lines.push('');
    lines.push(
      `ยอดชำระสุทธิ: ${(rec.grandTotalAmount || rec.buyerPaidProductAmount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท (ค่าส่ง ${rec.buyerPaidShipping.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} บาท)`
    );
    if (rec.paymentMethod) {
      lines.push(`ช่องทางชำระเงิน: ${rec.paymentMethod}`);
    }
  }

  return lines.join('\n');
}
