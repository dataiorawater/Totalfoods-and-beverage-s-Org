import type { Product } from '../types';

interface ProductSortMeta {
  isBGrade: boolean;
  brandRank: number;
  sizeRank: number;
  name: string;
}

/**
 * Computes deterministic sorting priority matching the sales order catalog order:
 * 1. ไอโอร่า (350, 600, 1,500)
 * 2. ฮาวาย (350, 600, 1,500)
 * 3. Momo
 * 4. Crystal
 * 5. Other standard products
 * 6. B-grade products (ลงท้ายด้วยเกรดบี / เกรด B) — always sorted last
 */
export function getProductDisplaySortMeta(p: Pick<Product, 'name' | 'sku'>): ProductSortMeta {
  const name = String(p.name || '').replace(/\s+/g, ' ').trim();
  const sku = String(p.sku || '').trim();
  const combined = `${name} ${sku}`;

  // 1. Check B-grade suffix/label FIRST so e.g. "ไอโอร่า 600 เกรดบี" always sorts last
  const isBGrade = /(?:เกรด\s*บี|เกรด\s*b|b[\s-]*grade|\bgrade\s*b\b|\(\s*b\s*\)|[-–]\s*b\s*$)/i.test(
    combined
  );

  // 2. Brand priority: ไอโอร่า -> ฮาวาย -> Momo -> Crystal -> Others
  let brandRank = 4;
  if (/ไอโอร่า|iora/i.test(combined)) {
    brandRank = 0;
  } else if (/ฮาวาย|hawaii/i.test(combined)) {
    brandRank = 1;
  } else if (/momo|โมโม่|โมโม/i.test(combined)) {
    brandRank = 2;
  } else if (/crystal|คริสตัล/i.test(combined)) {
    brandRank = 3;
  }

  // 3. Size priority: 350 -> 600 -> 1,500 (1.5L) -> ascending ml -> fallback
  const normalizedSizeText = name.replace(/(\d),(\d{3})/g, '$1$2');
  let sizeRank = 999999;
  if (/(?:^|[^\d])350(?:\s*(?:มล|ml|cc)|[^\d]|$)/i.test(normalizedSizeText)) {
    sizeRank = 1;
  } else if (/(?:^|[^\d])600(?:\s*(?:มล|ml|cc)|[^\d]|$)/i.test(normalizedSizeText)) {
    sizeRank = 2;
  } else if (
    /(?:^|[^\d])1500(?:\s*(?:มล|ml|cc)|[^\d]|$)/i.test(normalizedSizeText) ||
    /(?:^|[^\d])1\.5\s*(?:ลิตร|ล\.?|l\b)/i.test(normalizedSizeText)
  ) {
    sizeRank = 3;
  } else {
    const mlMatch = normalizedSizeText.match(/(\d+(?:\.\d+)?)\s*(?:มล\.?|ml|cc)/i);
    if (mlMatch) {
      sizeRank = 100 + parseFloat(mlMatch[1]);
    } else {
      const literMatch = normalizedSizeText.match(/(\d+(?:\.\d+)?)\s*(?:ลิตร|ล\.?|l\b)/i);
      if (literMatch) {
        sizeRank = 100 + parseFloat(literMatch[1]) * 1000;
      }
    }
  }

  return { isBGrade, brandRank, sizeRank, name };
}

export function compareProductDisplayOrder(
  a: Pick<Product, 'name' | 'sku'>,
  b: Pick<Product, 'name' | 'sku'>
): number {
  const mA = getProductDisplaySortMeta(a);
  const mB = getProductDisplaySortMeta(b);

  if (mA.isBGrade !== mB.isBGrade) {
    return mA.isBGrade ? 1 : -1;
  }
  if (mA.brandRank !== mB.brandRank) {
    return mA.brandRank - mB.brandRank;
  }
  if (mA.sizeRank !== mB.sizeRank) {
    return mA.sizeRank - mB.sizeRank;
  }
  return mA.name.localeCompare(mB.name, 'th');
}
