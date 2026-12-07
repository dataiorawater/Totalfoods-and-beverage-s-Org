import { Product } from '../types';

export interface DriverProductSkuLookupIndex {
  exactMap: Map<string, Product>;
  compactMap: Map<string, Product>;
  prefixEntries: Array<{ upperSku: string; product: Product }>;
}

export interface DriverResolvedProductDisplay {
  displayName: string;
  rawName: string;
  matchedFromCatalog: boolean;
  catalogSku?: string;
}

export function buildDriverProductSkuLookup(products: Product[]): DriverProductSkuLookupIndex {
  const exactMap = new Map<string, Product>();
  const compactMap = new Map<string, Product>();
  const prefixEntries: Array<{ upperSku: string; product: Product }> = [];

  for (const prod of products) {
    const rawSku = String(prod.sku || '').trim();
    const rawName = String(prod.name || '').trim();
    if (!rawSku || !rawName) continue;
    const upper = rawSku.toUpperCase();
    if (!exactMap.has(upper)) {
      exactMap.set(upper, prod);
    }
    const compact = upper.replace(/[^A-Z0-9]/g, '');
    if (compact && !compactMap.has(compact)) {
      compactMap.set(compact, prod);
    }
    if (upper.length >= 4) {
      prefixEntries.push({ upperSku: upper, product: prod });
    }
  }

  prefixEntries.sort((a, b) => b.upperSku.length - a.upperSku.length);
  return { exactMap, compactMap, prefixEntries };
}

export function resolveDriverProductDisplayInfo(
  sku: string | undefined,
  fallbackProductName: string | undefined,
  lookup: DriverProductSkuLookupIndex
): DriverResolvedProductDisplay {
  const rawSku = String(sku || '').trim();
  const rawName = String(fallbackProductName || '').trim();

  if (rawSku && rawSku !== '-') {
    const upper = rawSku.toUpperCase();
    let matched = lookup.exactMap.get(upper);
    if (!matched) {
      const compact = upper.replace(/[^A-Z0-9]/g, '');
      if (compact) matched = lookup.compactMap.get(compact);
    }
    if (!matched) {
      const prefixHit = lookup.prefixEntries.find(
        (entry) =>
          upper.startsWith(entry.upperSku) &&
          /^[^0-9]/.test(upper.slice(entry.upperSku.length))
      );
      if (prefixHit) matched = prefixHit.product;
    }

    if (matched && matched.name.trim()) {
      const isFreebieRow =
        /^\[(?:ของแถม|แถมฟรี)\]/i.test(rawName) || /-FREE(?:-\d+)?$/i.test(upper);
      const baseCatalogName = matched.name.trim();
      return {
        displayName: isFreebieRow ? `[ของแถม] ${baseCatalogName}` : baseCatalogName,
        rawName,
        matchedFromCatalog: true,
        catalogSku: matched.sku.trim(),
      };
    }
  }

  return {
    displayName: rawName || rawSku || '-',
    rawName,
    matchedFromCatalog: false,
  };
}
