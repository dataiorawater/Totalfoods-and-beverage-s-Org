import {
  CompletedJobExpenseRow,
  HiredSkuMappingConfig,
  Product,
  WaterSizeKey,
} from '../types';

export type HiredTableViewMode = 'size_columns' | 'accounting_sku';

export const WATER_SIZE_KEYS: WaterSizeKey[] = ['350ml', '600ml', '1500ml'];

export interface ResolvedSkuInfo {
  sizeKey: WaterSizeKey;
  sizeLabel: string;
  productId: string;
  sku: string;
  name: string;
  unit: string;
  source: 'manual' | 'auto' | 'fallback';
}

export type ResolvedHiredSkuMap = Record<WaterSizeKey, ResolvedSkuInfo>;

export interface ExpandedAccountingLine {
  row: CompletedJobExpenseRow;
  lineIndex: number;
  lineCount: number;
  isFirstLine: boolean;
  sizeKey: WaterSizeKey | null;
  sku: string;
  productName: string;
  unit: string;
  qty: number;
}

export interface SkuSummaryRow {
  key: string;
  sizeKey: WaterSizeKey | null;
  sizeLabel: string;
  sku: string;
  productName: string;
  unit: string;
  totalPacks: number;
  orderCount: number;
  percentage: number;
}

const FALLBACK_SKU_DEFS: Record<
  WaterSizeKey,
  { sizeLabel: string; sku: string; name: string; unit: string }
> = {
  '350ml': {
    sizeLabel: '350 ml',
    sku: 'W-350',
    name: 'น้ำดื่ม 350 ml.',
    unit: 'แพ็ค',
  },
  '600ml': {
    sizeLabel: '600 ml',
    sku: 'W-600',
    name: 'น้ำดื่ม 600 ml.',
    unit: 'แพ็ค',
  },
  '1500ml': {
    sizeLabel: '1500 ml',
    sku: 'W-1500',
    name: 'น้ำดื่ม 1500 ml.',
    unit: 'แพ็ค',
  },
};

function matchesWaterSizePattern(text: string, sizeKey: WaterSizeKey): boolean {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!normalized) return false;

  if (sizeKey === '350ml') {
    if (/(?:^|[^\d])1350(?:[^\d]|$)/.test(normalized)) return false;
    return /(?:^|[^\d])350(?:\s*ml|\s*มล\.?|\s*cc|[^\d]|$)/.test(normalized);
  }
  if (sizeKey === '600ml') {
    if (/(?:^|[^\d])1600(?:[^\d]|$)/.test(normalized)) return false;
    return /(?:^|[^\d])600(?:\s*ml|\s*มล\.?|\s*cc|[^\d]|$)/.test(normalized);
  }
  // 1500ml / 1.5L
  return (
    /(?:^|[^\d])1,?500(?:\s*ml|\s*มล\.?|\s*cc|[^\d]|$)/.test(normalized) ||
    /(?:^|[^\d])1\.5\s*(?:l|ลิตร|ล\.?)(?:[^\w]|$)/.test(normalized)
  );
}

/**
 * Automatically finds the best matching Product from the Google Sheets `Products`
 * tab for a given water size (`350ml` | `600ml` | `1500ml`).
 */
export function autoMatchProductForWaterSize(
  products: Product[] | undefined,
  sizeKey: WaterSizeKey
): Product | null {
  if (!products || products.length === 0) return null;

  let bestProduct: Product | null = null;
  let bestScore = -1;

  for (const product of products) {
    const name = String(product.name || '').trim();
    const sku = String(product.sku || '').trim();
    const unit = String(product.unit || '').trim();
    const category = String(product.category || '').trim();
    const combined = `${sku} ${name}`;

    const nameMatch = matchesWaterSizePattern(name, sizeKey);
    const skuMatch = matchesWaterSizePattern(sku, sizeKey);
    if (!nameMatch && !skuMatch && !matchesWaterSizePattern(combined, sizeKey)) {
      continue;
    }

    let score = 10;
    if (skuMatch) score += 8;
    if (nameMatch) score += 6;
    if (sku.length > 0) score += 4;
    if (/แพ็ค|pack/i.test(`${name} ${unit}`)) score += 4;
    if (/น้ำดื่ม|water/i.test(`${name} ${category}`)) score += 3;
    // Prefer standard drinking water items over cups/bottles-only accessories if multiple match
    if (/ขวดเปล่า|ฝา|ลัง|ถัง/i.test(name)) score -= 5;

    if (score > bestScore) {
      bestScore = score;
      bestProduct = product;
    }
  }

  return bestProduct;
}

/**
 * Resolves the effective SKU & product name for each of the 3 water sizes:
 * Priority: Manual override saved in HiredRateConfig -> Auto-match from `Products` sheet -> Clean fallback.
 */
export function resolveHiredSkuMap(
  products: Product[] | undefined,
  savedMapping?: HiredSkuMappingConfig
): ResolvedHiredSkuMap {
  const list = products || [];

  const resolveOne = (sizeKey: WaterSizeKey): ResolvedSkuInfo => {
    const fb = FALLBACK_SKU_DEFS[sizeKey];
    const savedKey = String(savedMapping?.[sizeKey] || '').trim();

    if (savedKey) {
      const exactProduct =
        list.find((p) => String(p.id || '').trim() === savedKey) ||
        list.find((p) => String(p.sku || '').trim() === savedKey);
      if (exactProduct) {
        const cleanSku = String(exactProduct.sku || '').trim() || String(exactProduct.id || '').trim() || fb.sku;
        return {
          sizeKey,
          sizeLabel: fb.sizeLabel,
          productId: exactProduct.id,
          sku: cleanSku,
          name: String(exactProduct.name || '').trim() || fb.name,
          unit: String(exactProduct.unit || '').trim() || fb.unit,
          source: 'manual',
        };
      }
    }

    const autoProduct = autoMatchProductForWaterSize(list, sizeKey);
    if (autoProduct) {
      const cleanSku = String(autoProduct.sku || '').trim() || String(autoProduct.id || '').trim() || fb.sku;
      return {
        sizeKey,
        sizeLabel: fb.sizeLabel,
        productId: autoProduct.id,
        sku: cleanSku,
        name: String(autoProduct.name || '').trim() || fb.name,
        unit: String(autoProduct.unit || '').trim() || fb.unit,
        source: 'auto',
      };
    }

    return {
      sizeKey,
      sizeLabel: fb.sizeLabel,
      productId: '',
      sku: fb.sku,
      name: fb.name,
      unit: fb.unit,
      source: 'fallback',
    };
  };

  return {
    '350ml': resolveOne('350ml'),
    '600ml': resolveOne('600ml'),
    '1500ml': resolveOne('1500ml'),
  };
}

function splitRecordSkuTokens(rawSku: string, expectedCount: number): string[] {
  const primary = rawSku
    .split(/[,;|\n+]+|\s+\/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (primary.length > 1) return primary;

  if (rawSku.includes('/')) {
    const slashTokens = rawSku
      .split('/')
      .map((t) => t.trim())
      .filter(Boolean);
    if (
      slashTokens.length === expectedCount &&
      slashTokens.every((t) => t.length >= 2) &&
      slashTokens.some(
        (t) =>
          matchesWaterSizePattern(t, '350ml') ||
          matchesWaterSizePattern(t, '600ml') ||
          matchesWaterSizePattern(t, '1500ml')
      )
    ) {
      return slashTokens;
    }
  }

  return primary;
}

function findProductByExactSku(
  products: Product[] | undefined,
  sku: string
): Product | null {
  if (!products || products.length === 0) return null;
  const target = sku.trim().toLowerCase();
  if (!target || target === '-') return null;
  return (
    products.find((p) => String(p.sku || '').trim().toLowerCase() === target) ||
    null
  );
}

/**
 * Expands a CompletedJobExpenseRow into 1..3 accounting line items (only sizes with qty > 0).
 * Always pulls the displayed `sku` (รหัสสินค้า) from the `SKU` column of `Completed_Jobs`
 * (`row.record.sku`), falling back to the mapped SKU only when `row.record.sku` is blank.
 * Guarantees at least 1 line item even if all 3 quantities are 0 so the order never disappears.
 */
export function expandRowToAccountingLines(
  row: CompletedJobExpenseRow,
  skuMap: ResolvedHiredSkuMap,
  products?: Product[]
): ExpandedAccountingLine[] {
  const activeSizes: Array<{ sizeKey: WaterSizeKey; qty: number }> = [];
  if (row.qty350ml > 0) activeSizes.push({ sizeKey: '350ml', qty: row.qty350ml });
  if (row.qty600ml > 0) activeSizes.push({ sizeKey: '600ml', qty: row.qty600ml });
  if (row.qty1500ml > 0) activeSizes.push({ sizeKey: '1500ml', qty: row.qty1500ml });

  const rawRecordSku = String(row.record?.sku || '').trim();
  const hasRecordSku = rawRecordSku.length > 0 && rawRecordSku !== '-';

  if (activeSizes.length === 0) {
    const matchedProduct = hasRecordSku
      ? findProductByExactSku(products, rawRecordSku)
      : null;
    return [
      {
        row,
        lineIndex: 0,
        lineCount: 1,
        isFirstLine: true,
        sizeKey: null,
        sku: hasRecordSku ? rawRecordSku : '-',
        productName:
          String(matchedProduct?.name || '').trim() || 'ไม่ระบุรายการสินค้า',
        unit: String(matchedProduct?.unit || '').trim() || 'แพ็ค',
        qty: row.totalPacks || 0,
      },
    ];
  }

  // Resolve per-line SKU values from `Completed_Jobs.SKU`
  let resolvedLineSkus: string[];
  if (!hasRecordSku) {
    resolvedLineSkus = activeSizes.map((item) => skuMap[item.sizeKey].sku);
  } else if (activeSizes.length === 1) {
    resolvedLineSkus = [rawRecordSku];
  } else {
    const tokens = splitRecordSkuTokens(rawRecordSku, activeSizes.length);
    if (tokens.length > 1) {
      const usedTokenIndices = new Set<number>();
      resolvedLineSkus = activeSizes.map((item, idx) => {
        const matchedIdx = tokens.findIndex(
          (tok, tIdx) =>
            !usedTokenIndices.has(tIdx) &&
            matchesWaterSizePattern(tok, item.sizeKey)
        );
        if (matchedIdx >= 0) {
          usedTokenIndices.add(matchedIdx);
          return tokens[matchedIdx];
        }
        if (tokens.length === activeSizes.length && !usedTokenIndices.has(idx)) {
          usedTokenIndices.add(idx);
          return tokens[idx];
        }
        return rawRecordSku;
      });
    } else {
      resolvedLineSkus = activeSizes.map(() => rawRecordSku);
    }
  }

  return activeSizes.map((item, idx) => {
    const info = skuMap[item.sizeKey];
    const lineSku = resolvedLineSkus[idx] || info.sku;
    const exactProduct = findProductByExactSku(products, lineSku);

    return {
      row,
      lineIndex: idx,
      lineCount: activeSizes.length,
      isFirstLine: idx === 0,
      sizeKey: item.sizeKey,
      sku: lineSku,
      productName: String(exactProduct?.name || '').trim() || info.name,
      unit: String(exactProduct?.unit || '').trim() || info.unit,
      qty: item.qty,
    };
  });
}

/**
 * Computes aggregated SKU totals across a list of expense rows for accounting summaries.
 * Aggregates directly from expanded accounting lines so the summary matches the
 * `Completed_Jobs` SKU codes displayed in the detail table.
 */
export function computeSkuSummaryRows(
  rows: CompletedJobExpenseRow[],
  skuMap: ResolvedHiredSkuMap,
  products?: Product[]
): SkuSummaryRow[] {
  const groups = new Map<
    string,
    {
      key: string;
      sizeKey: WaterSizeKey | null;
      sizeLabels: Set<string>;
      sku: string;
      productName: string;
      unit: string;
      totalPacks: number;
      orderIds: Set<string>;
    }
  >();

  let grandTotalPacks = 0;

  for (const r of rows) {
    const lines = expandRowToAccountingLines(r, skuMap, products);
    for (const line of lines) {
      if (line.qty <= 0) continue;

      const skuClean = String(line.sku || '').trim() || '-';
      const nameClean = String(line.productName || '').trim() || 'ไม่ระบุรายการสินค้า';
      const groupKey = `${skuClean.toLowerCase()}||${nameClean.toLowerCase()}`;

      let entry = groups.get(groupKey);
      if (!entry) {
        entry = {
          key: groupKey,
          sizeKey: line.sizeKey,
          sizeLabels: new Set<string>(),
          sku: skuClean,
          productName: nameClean,
          unit: line.unit || 'แพ็ค',
          totalPacks: 0,
          orderIds: new Set<string>(),
        };
        groups.set(groupKey, entry);
      }

      if (line.sizeKey) {
        entry.sizeLabels.add(FALLBACK_SKU_DEFS[line.sizeKey].sizeLabel);
        if (!entry.sizeKey) entry.sizeKey = line.sizeKey;
      }

      entry.totalPacks += line.qty;
      entry.orderIds.add(r.record.uid);
      grandTotalPacks += line.qty;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => {
      if (b.totalPacks !== a.totalPacks) return b.totalPacks - a.totalPacks;
      return a.sku.localeCompare(b.sku, 'th');
    })
    .map((entry) => {
      const pct =
        grandTotalPacks > 0
          ? Math.round((entry.totalPacks / grandTotalPacks) * 1000) / 10
          : 0;
      return {
        key: entry.key,
        sizeKey: entry.sizeKey,
        sizeLabel:
          entry.sizeLabels.size > 0
            ? Array.from(entry.sizeLabels).join(', ')
            : '-',
        sku: entry.sku,
        productName: entry.productName,
        unit: entry.unit,
        totalPacks: entry.totalPacks,
        orderCount: entry.orderIds.size,
        percentage: pct,
      };
    });
}

export interface ProductNameSummaryRow {
  key: string;
  productName: string;
  sizeLabel: string;
  unit: string;
  totalPacks: number;
  orderCount: number;
  percentage: number;
}

/**
 * Computes aggregated totals grouped strictly by normalized product name so
 * identical product names (even across different SKU codes) are summed together.
 */
export function computeProductNameSummaryRows(
  rows: CompletedJobExpenseRow[],
  skuMap: ResolvedHiredSkuMap,
  products?: Product[]
): ProductNameSummaryRow[] {
  const groups = new Map<
    string,
    {
      key: string;
      productName: string;
      sizeLabels: Set<string>;
      unit: string;
      totalPacks: number;
      orderIds: Set<string>;
    }
  >();

  let grandTotalPacks = 0;

  for (const r of rows) {
    const lines = expandRowToAccountingLines(r, skuMap, products);
    for (const line of lines) {
      if (line.qty <= 0) continue;

      const nameClean =
        String(line.productName || '')
          .replace(/\s+/g, ' ')
          .trim() || 'ไม่ระบุรายการสินค้า';
      const groupKey = nameClean.toLowerCase();

      let entry = groups.get(groupKey);
      if (!entry) {
        entry = {
          key: groupKey,
          productName: nameClean,
          sizeLabels: new Set<string>(),
          unit: line.unit || 'แพ็ค',
          totalPacks: 0,
          orderIds: new Set<string>(),
        };
        groups.set(groupKey, entry);
      }

      if (line.sizeKey) {
        entry.sizeLabels.add(FALLBACK_SKU_DEFS[line.sizeKey].sizeLabel);
      }

      entry.totalPacks += line.qty;
      entry.orderIds.add(r.record.uid);
      grandTotalPacks += line.qty;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => {
      if (b.totalPacks !== a.totalPacks) return b.totalPacks - a.totalPacks;
      return a.productName.localeCompare(b.productName, 'th');
    })
    .map((entry) => {
      const pct =
        grandTotalPacks > 0
          ? Math.round((entry.totalPacks / grandTotalPacks) * 1000) / 10
          : 0;
      return {
        key: entry.key,
        productName: entry.productName,
        sizeLabel:
          entry.sizeLabels.size > 0
            ? Array.from(entry.sizeLabels).join(', ')
            : '-',
        unit: entry.unit,
        totalPacks: entry.totalPacks,
        orderCount: entry.orderIds.size,
        percentage: pct,
      };
    });
}

