import type {
  CashvanAppliedPromotionSummary,
  CashvanPromotion,
  CashvanSaleLineItem,
  CashvanVanStockRow,
  Product,
} from '../types';
import { normalizeInventoryProductKey } from './warehouseInventoryService';
import { normalizeWarehouseId } from './warehouseService';

export interface CashvanCartProductInput {
  productKey: string;
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  qty: number;
  regularUnitPrice: number;
}

export interface CashvanCartBundleInput {
  promotionId: string;
  qty: number;
}

export interface CashvanPromoUpsellHint {
  promotionId: string;
  promotionName: string;
  message: string;
}

export interface CashvanStockShortage {
  productKey: string;
  productName: string;
  unit: string;
  requiredQty: number;
  availableQty: number;
}

export interface CashvanCartEvaluationResult {
  items: CashvanSaleLineItem[];
  appliedPromotions: CashvanAppliedPromotionSummary[];
  upsellHints: CashvanPromoUpsellHint[];
  subtotalBeforeDiscount: number;
  promoDiscountTotal: number;
  billPromoDiscount: number;
  manualBillDiscount: number;
  netTotal: number;
  requiredQtyByProductKey: Record<string, number>;
  stockShortages: CashvanStockShortage[];
}

export function isPromotionEligibleForContext(
  promo: CashvanPromotion,
  ctx: { dateYmd: string; warehouseId: string; routeId?: string }
): boolean {
  if (!promo || !promo.isActive) return false;
  const dateYmd = String(ctx.dateYmd || '').slice(0, 10);
  if (promo.startDate && dateYmd && dateYmd < promo.startDate) return false;
  if (promo.endDate && dateYmd && dateYmd > promo.endDate) return false;

  const targetWh = normalizeWarehouseId(ctx.warehouseId);
  if (Array.isArray(promo.warehouseIds) && promo.warehouseIds.length > 0) {
    const allowedWh = promo.warehouseIds.map((w) => normalizeWarehouseId(w));
    if (!allowedWh.includes(targetWh)) return false;
  }

  if (Array.isArray(promo.routeIds) && promo.routeIds.length > 0) {
    const routeId = String(ctx.routeId || '').trim();
    if (!routeId || !promo.routeIds.includes(routeId)) return false;
  }

  return true;
}

export function getBundleRegularPrice(promo: CashvanPromotion): number {
  const items = Array.isArray(promo.bundleItems) ? promo.bundleItems : [];
  return items.reduce(
    (sum, it) => sum + Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.regularUnitPrice) || 0),
    0
  );
}

export function computeMaxBundlesFromVanStock(
  promo: CashvanPromotion,
  vanStockByKey: Map<string, CashvanVanStockRow>
): number {
  if (promo.type !== 'bundle' || !Array.isArray(promo.bundleItems) || promo.bundleItems.length === 0) {
    return 0;
  }
  let maxSets = Infinity;
  for (const comp of promo.bundleItems) {
    const need = Math.max(1, Math.round(Number(comp.qty) || 0));
    const key = normalizeInventoryProductKey(comp.productName);
    const stockRow = vanStockByKey.get(key);
    const avail = Math.max(0, Math.floor(stockRow?.systemRemainingQty || 0));
    const possible = Math.floor(avail / need);
    if (possible < maxSets) maxSets = possible;
  }
  if (!Number.isFinite(maxSets)) return 0;
  if (promo.maxPerBill && promo.maxPerBill > 0) {
    return Math.min(maxSets, promo.maxPerBill);
  }
  return maxSets;
}

export function findApplicableTierPrice(
  productName: string,
  qty: number,
  regularPrice: number,
  eligiblePromos: CashvanPromotion[]
): { unitPrice: number; promo?: CashvanPromotion } {
  const targetKey = normalizeInventoryProductKey(productName);
  let bestPrice = regularPrice;
  let bestPromo: CashvanPromotion | undefined;

  for (const promo of eligiblePromos) {
    if (promo.type !== 'tiered_price' || !promo.tierProductName || !Array.isArray(promo.tiers)) {
      continue;
    }
    if (normalizeInventoryProductKey(promo.tierProductName) !== targetKey) continue;
    const sorted = [...promo.tiers]
      .filter((t) => Number(t.minQty) > 0 && Number(t.unitPrice) >= 0)
      .sort((a, b) => b.minQty - a.minQty);
    const match = sorted.find((t) => qty >= t.minQty);
    if (match && match.unitPrice < bestPrice) {
      bestPrice = match.unitPrice;
      bestPromo = promo;
    }
  }

  return { unitPrice: bestPrice, promo: bestPromo };
}

export function evaluateCashvanCart(params: {
  productsInCart: CashvanCartProductInput[];
  bundlesInCart: CashvanCartBundleInput[];
  eligiblePromotions: CashvanPromotion[];
  vanStockByKey: Map<string, CashvanVanStockRow>;
  allProducts: Product[];
  manualDiscountMode?: 'amount' | 'percent';
  manualDiscountInput?: number;
}): CashvanCartEvaluationResult {
  const {
    productsInCart,
    bundlesInCart,
    eligiblePromotions,
    vanStockByKey,
    allProducts,
    manualDiscountMode = 'amount',
    manualDiscountInput = 0,
  } = params;

  const lines: CashvanSaleLineItem[] = [];
  const appliedMap = new Map<string, CashvanAppliedPromotionSummary>();
  const upsellHints: CashvanPromoUpsellHint[] = [];
  const requiredByKey = new Map<string, { qty: number; name: string; unit: string }>();

  const addRequiredStock = (name: string, unit: string, qty: number) => {
    if (qty <= 0) return;
    const key = normalizeInventoryProductKey(name);
    const prev = requiredByKey.get(key);
    if (prev) {
      prev.qty += qty;
    } else {
      requiredByKey.set(key, { qty, name, unit });
    }
  };

  const promoById = new Map<string, CashvanPromotion>();
  eligiblePromotions.forEach((p) => promoById.set(p.id, p));

  let subtotalBeforeDiscount = 0;
  let itemPromoDiscountTotal = 0;

  // 1) Evaluate Bundle Sets
  for (const bInput of bundlesInCart) {
    const qty = Math.max(0, Math.floor(Number(bInput.qty) || 0));
    if (qty <= 0) continue;
    const promo = promoById.get(bInput.promotionId);
    if (!promo || promo.type !== 'bundle' || !promo.bundleItems?.length) continue;

    const cappedQty =
      promo.maxPerBill && promo.maxPerBill > 0 ? Math.min(qty, promo.maxPerBill) : qty;
    const regularUnitPrice = getBundleRegularPrice(promo);
    const bundleUnitPrice = Math.max(0, Number(promo.bundlePrice) || 0);
    const regularLineTotal = regularUnitPrice * cappedQty;
    const lineTotal = bundleUnitPrice * cappedQty;
    const discountAmount = Math.max(0, regularLineTotal - lineTotal);

    const components = promo.bundleItems.map((comp) => {
      const compTotalQty = Math.max(1, Math.round(Number(comp.qty) || 0)) * cappedQty;
      addRequiredStock(comp.productName, comp.unit || 'แพค', compTotalQty);
      return {
        productId: comp.productId,
        sku: comp.sku,
        productName: comp.productName,
        unit: comp.unit || 'แพค',
        qtyPerBundle: Math.max(1, Math.round(Number(comp.qty) || 0)),
        totalQty: compTotalQty,
      };
    });

    subtotalBeforeDiscount += regularLineTotal;
    itemPromoDiscountTotal += discountAmount;

    lines.push({
      id: `bundle_${promo.id}`,
      lineType: 'bundle',
      productName: promo.name,
      unit: 'เซ็ต',
      qty: cappedQty,
      regularUnitPrice,
      unitPrice: bundleUnitPrice,
      lineTotal,
      discountAmount,
      promotionId: promo.id,
      promotionName: promo.name,
      bundleComponents: components,
    });

    appliedMap.set(promo.id, {
      promotionId: promo.id,
      promotionName: promo.name,
      promotionType: 'bundle',
      discountAmount,
      timesApplied: cappedQty,
    });
  }

  // 2) Evaluate Regular Product Lines + Tiered Pricing
  const productQtyByKey = new Map<string, number>();
  for (const item of productsInCart) {
    const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
    if (qty <= 0) continue;
    const key = normalizeInventoryProductKey(item.productName);
    productQtyByKey.set(key, (productQtyByKey.get(key) || 0) + qty);
    addRequiredStock(item.productName, item.unit || 'แพค', qty);

    const regularPrice = Math.max(0, Number(item.regularUnitPrice) || 0);
    const { unitPrice, promo } = findApplicableTierPrice(
      item.productName,
      qty,
      regularPrice,
      eligiblePromotions
    );

    const regularLineTotal = regularPrice * qty;
    const lineTotal = unitPrice * qty;
    const discountAmount = Math.max(0, regularLineTotal - lineTotal);

    subtotalBeforeDiscount += regularLineTotal;
    itemPromoDiscountTotal += discountAmount;

    lines.push({
      id: `prod_${key}`,
      lineType: 'product',
      productId: item.productId,
      sku: item.sku,
      productName: item.productName,
      unit: item.unit || 'แพค',
      qty,
      regularUnitPrice: regularPrice,
      unitPrice,
      lineTotal,
      discountAmount,
      promotionId: promo?.id,
      promotionName: promo?.name,
    });

    if (promo && discountAmount > 0) {
      const prev = appliedMap.get(promo.id);
      if (prev) {
        prev.discountAmount += discountAmount;
        prev.timesApplied += 1;
      } else {
        appliedMap.set(promo.id, {
          promotionId: promo.id,
          promotionName: promo.name,
          promotionType: 'tiered_price',
          discountAmount,
          timesApplied: 1,
        });
      }
    }

    // Check next tier upsell hint
    for (const p of eligiblePromotions) {
      if (p.type !== 'tiered_price' || !p.tierProductName || !Array.isArray(p.tiers)) continue;
      if (normalizeInventoryProductKey(p.tierProductName) !== key) continue;
      const nextTier = [...p.tiers]
        .filter((t) => t.minQty > qty && t.unitPrice < unitPrice)
        .sort((a, b) => a.minQty - b.minQty)[0];
      if (nextTier) {
        const diff = nextTier.minQty - qty;
        if (diff <= 5) {
          upsellHints.push({
            promotionId: p.id,
            promotionName: p.name,
            message: `${item.productName}: เพิ่มอีก ${diff} ${item.unit || 'แพค'} ลดเหลือ ฿${nextTier.unitPrice.toLocaleString('th-TH')}/${item.unit || 'แพค'}`,
          });
        }
      }
    }
  }

  // 3) Evaluate Buy X Get Y Automatic Freebies
  for (const promo of eligiblePromotions) {
    if (promo.type !== 'buy_x_get_y') continue;
    const buyQtyReq = Math.max(1, Math.floor(Number(promo.buyQty) || 0));
    const freeQtyPerTrigger = Math.max(1, Math.floor(Number(promo.freeQty) || 0));
    if (!promo.buyProductName || !promo.freeProductName || buyQtyReq <= 0) continue;

    const buyKey = normalizeInventoryProductKey(promo.buyProductName);
    const boughtQty = productQtyByKey.get(buyKey) || 0;
    if (boughtQty <= 0) continue;

    const rawTriggers = Math.floor(boughtQty / buyQtyReq);
    const triggers =
      promo.maxPerBill && promo.maxPerBill > 0
        ? Math.min(rawTriggers, promo.maxPerBill)
        : rawTriggers;

    if (triggers > 0) {
      const freeQty = triggers * freeQtyPerTrigger;
      const freeKey = normalizeInventoryProductKey(promo.freeProductName);
      const matchedCatalog = allProducts.find(
        (p) => normalizeInventoryProductKey(p.name) === freeKey
      );
      const stockRow = vanStockByKey.get(freeKey);
      const freeUnitPrice = Math.max(
        0,
        Number(stockRow?.unitPrice ?? matchedCatalog?.price ?? 0)
      );
      const freeUnit = promo.freeUnit || stockRow?.unit || matchedCatalog?.unit || 'แพค';

      addRequiredStock(promo.freeProductName, freeUnit, freeQty);

      lines.push({
        id: `free_${promo.id}`,
        lineType: 'freebie',
        productId: promo.freeProductId || matchedCatalog?.id,
        sku: stockRow?.sku || matchedCatalog?.sku,
        productName: promo.freeProductName,
        unit: freeUnit,
        qty: freeQty,
        regularUnitPrice: freeUnitPrice,
        unitPrice: 0,
        lineTotal: 0,
        discountAmount: freeUnitPrice * freeQty,
        promotionId: promo.id,
        promotionName: promo.name,
      });

      appliedMap.set(promo.id, {
        promotionId: promo.id,
        promotionName: promo.name,
        promotionType: 'buy_x_get_y',
        discountAmount: 0,
        freebieSummary: `แถม ${promo.freeProductName} × ${freeQty} ${freeUnit}`,
        timesApplied: triggers,
      });
    }

    // Upsell hint for next Buy X Get Y trigger
    const canTriggerMore =
      !promo.maxPerBill || promo.maxPerBill <= 0 || triggers < promo.maxPerBill;
    if (canTriggerMore) {
      const rem = boughtQty % buyQtyReq;
      const needed = buyQtyReq - rem;
      if (needed > 0 && needed <= Math.max(3, Math.ceil(buyQtyReq * 0.4))) {
        upsellHints.push({
          promotionId: promo.id,
          promotionName: promo.name,
          message: `เพิ่ม ${promo.buyProductName} อีก ${needed} ${promo.buyUnit || 'แพค'} รับฟรี ${promo.freeProductName} ${freeQtyPerTrigger} ${promo.freeUnit || 'แพค'}`,
        });
      }
    }
  }

  // 4) Evaluate Bill-Level Promo Discounts (pick the single best eligible bill discount)
  const subtotalAfterItemPromos = Math.max(0, subtotalBeforeDiscount - itemPromoDiscountTotal);
  let bestBillDiscount = 0;
  let bestBillPromo: CashvanPromotion | undefined;

  for (const promo of eligiblePromotions) {
    if (promo.type !== 'bill_discount') continue;
    const minAmt = Math.max(0, Number(promo.minBillAmount) || 0);
    if (subtotalAfterItemPromos < minAmt) {
      const gap = minAmt - subtotalAfterItemPromos;
      if (subtotalAfterItemPromos > 0 && gap > 0 && gap <= 300) {
        upsellHints.push({
          promotionId: promo.id,
          promotionName: promo.name,
          message: `ซื้อเพิ่มอีก ฿${Math.ceil(gap).toLocaleString('th-TH')} รับสิทธิ์ "${promo.name}"`,
        });
      }
      continue;
    }

    const val = Math.max(0, Number(promo.discountValue) || 0);
    let calc =
      promo.discountMode === 'percent'
        ? Math.round((subtotalAfterItemPromos * val) / 100)
        : val;
    if (promo.maxDiscountAmount && promo.maxDiscountAmount > 0) {
      calc = Math.min(calc, promo.maxDiscountAmount);
    }
    calc = Math.min(calc, subtotalAfterItemPromos);
    if (calc > bestBillDiscount) {
      bestBillDiscount = calc;
      bestBillPromo = promo;
    }
  }

  if (bestBillPromo && bestBillDiscount > 0) {
    appliedMap.set(bestBillPromo.id, {
      promotionId: bestBillPromo.id,
      promotionName: bestBillPromo.name,
      promotionType: 'bill_discount',
      discountAmount: bestBillDiscount,
      timesApplied: 1,
    });
  }

  const afterPromoSubtotal = Math.max(0, subtotalAfterItemPromos - bestBillDiscount);

  // 5) Manual Bill Discount (amount or percent)
  const cleanManualInput = Math.max(0, Number(manualDiscountInput) || 0);
  let manualBillDiscount =
    manualDiscountMode === 'percent'
      ? Math.round((afterPromoSubtotal * Math.min(100, cleanManualInput)) / 100)
      : cleanManualInput;
  manualBillDiscount = Math.min(manualBillDiscount, afterPromoSubtotal);

  const netTotal = Math.max(0, afterPromoSubtotal - manualBillDiscount);
  const promoDiscountTotal = itemPromoDiscountTotal + bestBillDiscount;

  // 6) Validate Stock Shortages Against Van Remaining Inventory
  const requiredQtyByProductKey: Record<string, number> = {};
  const stockShortages: CashvanStockShortage[] = [];

  for (const [key, req] of requiredByKey.entries()) {
    requiredQtyByProductKey[key] = req.qty;
    const stockRow = vanStockByKey.get(key);
    const availableQty = Math.max(0, Math.floor(stockRow?.systemRemainingQty || 0));
    if (req.qty > availableQty) {
      stockShortages.push({
        productKey: key,
        productName: req.name,
        unit: req.unit,
        requiredQty: req.qty,
        availableQty,
      });
    }
  }

  return {
    items: lines,
    appliedPromotions: Array.from(appliedMap.values()),
    upsellHints: upsellHints.slice(0, 4),
    subtotalBeforeDiscount,
    promoDiscountTotal,
    billPromoDiscount: bestBillDiscount,
    manualBillDiscount,
    netTotal,
    requiredQtyByProductKey,
    stockShortages,
  };
}

export function getPromotionTypeLabel(type: CashvanPromotion['type']): string {
  switch (type) {
    case 'bundle':
      return 'จัดเซ็ตคละราคาเหมา';
    case 'buy_x_get_y':
      return 'ซื้อครบแถมฟรี';
    case 'tiered_price':
      return 'ราคาขั้นบันได';
    case 'bill_discount':
      return 'ส่วนลดท้ายบิล';
  }
}

export function formatPromotionSummaryRule(promo: CashvanPromotion): string {
  switch (promo.type) {
    case 'bundle': {
      const comps = (promo.bundleItems || [])
        .map((c) => `${c.productName} ×${c.qty}`)
        .join(' + ');
      const reg = getBundleRegularPrice(promo);
      const save = Math.max(0, reg - (promo.bundlePrice || 0));
      return `${comps || 'เซ็ตสินค้า'} · ราคาเซ็ต ฿${(promo.bundlePrice || 0).toLocaleString('th-TH')}${save > 0 ? ` (ประหยัด ฿${save.toLocaleString('th-TH')})` : ''}`;
    }
    case 'buy_x_get_y':
      return `ซื้อ ${promo.buyProductName || '-'} ครบ ${promo.buyQty || 0} ${promo.buyUnit || 'แพค'} แถมฟรี ${promo.freeProductName || '-'} ${promo.freeQty || 0} ${promo.freeUnit || 'แพค'}`;
    case 'tiered_price': {
      const tiersText = [...(promo.tiers || [])]
        .sort((a, b) => a.minQty - b.minQty)
        .map((t) => `≥${t.minQty} = ฿${t.unitPrice.toLocaleString('th-TH')}`)
        .join(' / ');
      return `${promo.tierProductName || '-'}: ${tiersText || '-'}`;
    }
    case 'bill_discount': {
      const minText =
        promo.minBillAmount && promo.minBillAmount > 0
          ? `ซื้อครบ ฿${promo.minBillAmount.toLocaleString('th-TH')} `
          : 'ทุกบิล ';
      const discText =
        promo.discountMode === 'percent'
          ? `ลด ${promo.discountValue || 0}%${promo.maxDiscountAmount ? ` (สูงสุด ฿${promo.maxDiscountAmount.toLocaleString('th-TH')})` : ''}`
          : `ลด ฿${(promo.discountValue || 0).toLocaleString('th-TH')}`;
      return `${minText}${discText}`;
    }
  }
}
