import type { FleetVehicle, Product } from '../types';
import type {
  SalesDeliveryRoundName,
  SalesRoundSlotGroup,
} from '../utils/onlineOrderCsv';

export type PickListWaterSizeKey = '350ml' | '600ml' | '1500ml' | 'other';

export interface SalesPickListRow {
  rowKey: string;
  roundName: SalesDeliveryRoundName;
  slotIndex: number;
  vehicleName: string;
  vehiclePlate: string;
  ownershipLabel: string;
  driverName: string;
  orderRefs: string[];
  customerRefs: string[];
  brandKey: string;
  brandLabel: string;
  brandRank: number;
  isHawaii: boolean;
  qty350: number;
  qty600: number;
  qty1500: number;
  qtyOther: number;
  otherItemNotes: string[];
  totalPacks: number;
  isContinuationOfSameTruck: boolean;
}

export interface SalesPickListRoundSection {
  roundName: SalesDeliveryRoundName;
  roundIndex: number;
  truckCount: number;
  orderCount: number;
  hawaiiRowCount: number;
  rows: SalesPickListRow[];
  subtotal: {
    qty350: number;
    qty600: number;
    qty1500: number;
    qtyOther: number;
    totalPacks: number;
  };
}

export interface SalesPickListBrandGrandRow {
  brandKey: string;
  brandLabel: string;
  brandRank: number;
  isHawaii: boolean;
  truckCount: number;
  qty350: number;
  qty600: number;
  qty1500: number;
  qtyOther: number;
  totalPacks: number;
}

export interface SalesPickListDataset {
  planDateLabel: string;
  selectedRounds: SalesDeliveryRoundName[];
  sections: SalesPickListRoundSection[];
  brandGrandTotals: SalesPickListBrandGrandRow[];
  grandTotal: {
    roundCount: number;
    truckCount: number;
    orderCount: number;
    hawaiiRowCount: number;
    qty350: number;
    qty600: number;
    qty1500: number;
    qtyOther: number;
    totalPacks: number;
  };
}

export interface SalesPickListPrintParams {
  planDateLabel: string;
  selectedRounds: SalesDeliveryRoundName[];
  roundSlotGroups: SalesRoundSlotGroup[];
  fleetVehicles: FleetVehicle[];
  products: Product[];
  preparerName?: string;
}

const TOTAL_EMBLEM_SVG = `<svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" width="32" height="32" style="display:block;flex-shrink:0;">
  <defs>
    <clipPath id="pl-total-clip"><circle cx="60" cy="60" r="56" /></clipPath>
  </defs>
  <circle cx="60" cy="60" r="56" fill="#FFFFFF" />
  <g clip-path="url(#pl-total-clip)">
    <path d="M 4 8 C 36 8, 56 30, 56 60 C 56 90, 36 112, 4 112 Z" fill="#1E293B" />
    <path d="M 38 14 C 66 22, 92 40, 118 40 L 118 74 C 90 74, 64 52, 34 38 Z" fill="#64748B" />
    <path d="M 52 58 C 76 58, 96 68, 118 76 L 118 118 L 28 118 C 38 96, 44 76, 52 58 Z" fill="#CBD5E1" />
  </g>
  <circle cx="60" cy="60" r="55" stroke="#0F172A" stroke-width="2" />
</svg>`;

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getOwnershipLabel(ownership?: FleetVehicle['ownershipType']): string {
  switch (ownership) {
    case 'company':
      return 'รถบริษัท';
    case 'hired':
      return 'รถร่วม';
    case 'cash':
      return 'รถเงินสด';
    default:
      return '';
  }
}

export function classifyPickListWaterBrand(
  productName: string,
  sku: string
): { brandKey: string; brandLabel: string; brandRank: number; isHawaii: boolean } {
  const combined = `${String(productName || '')} ${String(sku || '')}`.replace(/\s+/g, ' ').trim();
  const isBGrade = /(?:เกรด\s*บี|เกรด\s*b|b[\s-]*grade|\bgrade\s*b\b|\(\s*b\s*\)|[-–]\s*b\s*$)/i.test(
    combined
  );
  const bSuffix = isBGrade ? ' (เกรด B)' : '';
  const bKey = isBGrade ? '_bgrade' : '';

  if (/ฮาวาย|hawaii/i.test(combined)) {
    return {
      brandKey: `hawaii${bKey}`,
      brandLabel: `น้ำฮาวาย (Hawaii)${bSuffix}`,
      brandRank: isBGrade ? 11 : 1,
      isHawaii: true,
    };
  }
  if (/ไอโอร่า|iora/i.test(combined)) {
    return {
      brandKey: `iora${bKey}`,
      brandLabel: `ไอโอร่า (IORA)${bSuffix}`,
      brandRank: isBGrade ? 10 : 0,
      isHawaii: false,
    };
  }
  if (/momo|โมโม่|โมโม/i.test(combined)) {
    return {
      brandKey: `momo${bKey}`,
      brandLabel: `Momo${bSuffix}`,
      brandRank: isBGrade ? 12 : 2,
      isHawaii: false,
    };
  }
  if (/crystal|คริสตัล/i.test(combined)) {
    return {
      brandKey: `crystal${bKey}`,
      brandLabel: `Crystal${bSuffix}`,
      brandRank: isBGrade ? 13 : 3,
      isHawaii: false,
    };
  }

  // Fallback: strip size/unit noise to show clean custom brand name if present
  const cleaned = String(productName || '')
    .replace(/\[(?:แถม|free)[^\]]*\]/gi, '')
    .replace(/\((?:แถม|free)[^)]*\)/gi, '')
    .replace(/(?:น้ำดื่ม|น้ำแร่)/g, '')
    .replace(/\b(?:350|600|1,?500|500)\s*(?:มล\.?|ml|cc)?\b/gi, '')
    .replace(/\b1\.5\s*(?:ลิตร|ล\.?|l)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned && cleaned.length <= 28) {
    return {
      brandKey: `other_${cleaned.toLowerCase()}${bKey}`,
      brandLabel: `${cleaned}${bSuffix}`,
      brandRank: isBGrade ? 14 : 4,
      isHawaii: false,
    };
  }

  return {
    brandKey: `other_standard${bKey}`,
    brandLabel: `น้ำดื่มอื่นๆ${bSuffix}`,
    brandRank: isBGrade ? 15 : 5,
    isHawaii: false,
  };
}

export function classifyPickListWaterSize(
  productName: string,
  sku: string
): PickListWaterSizeKey {
  const normalized = `${String(productName || '')} ${String(sku || '')}`
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();

  if (/(?:^|[^\d])350(?:\s*(?:มล\.?|ml|cc)|[^\d]|$)/i.test(normalized)) {
    return '350ml';
  }
  if (/(?:^|[^\d])600(?:\s*(?:มล\.?|ml|cc)|[^\d]|$)/i.test(normalized)) {
    return '600ml';
  }
  if (
    /(?:^|[^\d])1500(?:\s*(?:มล\.?|ml|cc)|[^\d]|$)/i.test(normalized) ||
    /(?:^|[^\d])1\.5\s*(?:ลิตร|ล\.?|l\b)/i.test(normalized)
  ) {
    return '1500ml';
  }
  return 'other';
}

export function buildSalesPickListDataset(
  params: Omit<SalesPickListPrintParams, 'preparerName'>
): SalesPickListDataset {
  const { planDateLabel, selectedRounds, roundSlotGroups, fleetVehicles, products } = params;
  const selectedSet = new Set(selectedRounds);

  const productBySku = new Map<string, Product>();
  const productByName = new Map<string, Product>();
  for (const p of products || []) {
    const skuKey = String(p.sku || '').trim().toUpperCase();
    if (skuKey) productBySku.set(skuKey, p);
    const nameKey = String(p.name || '').trim().toLowerCase();
    if (nameKey) productByName.set(nameKey, p);
  }

  const vehicleById = new Map<string, FleetVehicle>();
  const vehicleByPlate = new Map<string, FleetVehicle>();
  for (const v of fleetVehicles || []) {
    if (v.id) vehicleById.set(v.id, v);
    const pk = String(v.plateNumber || '').trim().toLowerCase();
    if (pk) vehicleByPlate.set(pk, v);
  }

  const sections: SalesPickListRoundSection[] = [];
  const grandBrandMap = new Map<
    string,
    {
      brandKey: string;
      brandLabel: string;
      brandRank: number;
      isHawaii: boolean;
      truckKeys: Set<string>;
      qty350: number;
      qty600: number;
      qty1500: number;
      qtyOther: number;
      totalPacks: number;
    }
  >();

  let totalTrucks = 0;
  let totalOrders = 0;
  let totalHawaiiRows = 0;
  let grand350 = 0;
  let grand600 = 0;
  let grand1500 = 0;
  let grandOther = 0;
  let grandPacks = 0;

  for (const group of roundSlotGroups) {
    if (!selectedSet.has(group.roundName)) continue;

    const occupiedSlots = group.slots.filter((slot) => Boolean(slot.trip && slot.trip.orders.length > 0));
    const roundRows: SalesPickListRow[] = [];
    let round350 = 0;
    let round600 = 0;
    let round1500 = 0;
    let roundOther = 0;
    let roundPacks = 0;
    let roundOrders = 0;
    let roundHawaiiRows = 0;

    occupiedSlots.forEach((slot, truckIdx) => {
      const trip = slot.trip!;
      const matchedVehicle =
        slot.vehicle ||
        (trip.vehicleId ? vehicleById.get(trip.vehicleId) : undefined) ||
        (trip.vehiclePlate
          ? vehicleByPlate.get(String(trip.vehiclePlate).trim().toLowerCase())
          : undefined);

      const ownershipLabel = getOwnershipLabel(matchedVehicle?.ownershipType);
      const driverName = String(
        trip.driverName || matchedVehicle?.driverName || ''
      ).trim();
      const rawPlate = String(
        matchedVehicle?.plateNumber || trip.vehiclePlate || ''
      ).trim();
      const vehiclePlate = rawPlate
        ? matchedVehicle?.province && !rawPlate.includes(matchedVehicle.province)
          ? `${rawPlate} ${matchedVehicle.province}`
          : rawPlate
        : 'ยังไม่ระบุทะเบียน';

      const vehicleModelLabel = [matchedVehicle?.brand, matchedVehicle?.model]
        .filter(Boolean)
        .join(' ')
        .trim();

      let vehicleName = '';
      if (ownershipLabel && driverName) {
        vehicleName = `${ownershipLabel} · ${driverName}`;
      } else if (driverName) {
        vehicleName = driverName;
      } else if (ownershipLabel && vehicleModelLabel) {
        vehicleName = `${ownershipLabel} · ${vehicleModelLabel}`;
      } else if (ownershipLabel) {
        vehicleName = `${ownershipLabel} (คันที่ ${slot.slotIndex})`;
      } else if (vehicleModelLabel) {
        vehicleName = vehicleModelLabel;
      } else {
        vehicleName = `รถจัดส่งเที่ยวที่ ${slot.slotIndex}`;
      }

      const orderRefs: string[] = [];
      const customerRefs: string[] = [];
      for (const ord of trip.orders) {
        if (ord.orderNumber && !orderRefs.includes(ord.orderNumber)) {
          orderRefs.push(ord.orderNumber);
        }
        if (ord.recipientName && !customerRefs.includes(ord.recipientName)) {
          customerRefs.push(ord.recipientName);
        }
      }
      roundOrders += trip.orders.length;

      // Aggregate water items on this truck grouped by Brand
      const brandBuckets = new Map<
        string,
        {
          brandKey: string;
          brandLabel: string;
          brandRank: number;
          isHawaii: boolean;
          qty350: number;
          qty600: number;
          qty1500: number;
          qtyOther: number;
          otherNoteMap: Map<string, number>;
          totalPacks: number;
        }
      >();

      for (const ord of trip.orders) {
        for (const item of ord.items || []) {
          if (item.isNonWater) continue;
          const packs = Number(item.totalPacks || item.quantity || 0);
          if (packs <= 0) continue;

          const skuUpper = String(item.sku || '').trim().toUpperCase();
          const nameLower = String(item.productName || '').trim().toLowerCase();
          const catalogMatch =
            (skuUpper ? productBySku.get(skuUpper) : undefined) ||
            (nameLower ? productByName.get(nameLower) : undefined);

          const effectiveName = catalogMatch?.name || item.productName || item.sku || '';
          const effectiveSku = catalogMatch?.sku || item.sku || '';

          const brandMeta = classifyPickListWaterBrand(effectiveName, effectiveSku);
          const sizeKey = classifyPickListWaterSize(effectiveName, effectiveSku);

          let bucket = brandBuckets.get(brandMeta.brandKey);
          if (!bucket) {
            bucket = {
              brandKey: brandMeta.brandKey,
              brandLabel: brandMeta.brandLabel,
              brandRank: brandMeta.brandRank,
              isHawaii: brandMeta.isHawaii,
              qty350: 0,
              qty600: 0,
              qty1500: 0,
              qtyOther: 0,
              otherNoteMap: new Map<string, number>(),
              totalPacks: 0,
            };
            brandBuckets.set(brandMeta.brandKey, bucket);
          }

          if (sizeKey === '350ml') bucket.qty350 += packs;
          else if (sizeKey === '600ml') bucket.qty600 += packs;
          else if (sizeKey === '1500ml') bucket.qty1500 += packs;
          else {
            bucket.qtyOther += packs;
            const shortLabel = (effectiveName || 'อื่นๆ').trim().slice(0, 26);
            bucket.otherNoteMap.set(
              shortLabel,
              (bucket.otherNoteMap.get(shortLabel) || 0) + packs
            );
          }
          bucket.totalPacks += packs;
        }
      }

      // Edge-case fallback if trip had totalPacks > 0 but items were empty/unparsed
      if (brandBuckets.size === 0 && trip.totalPacks > 0) {
        brandBuckets.set('other_standard', {
          brandKey: 'other_standard',
          brandLabel: 'น้ำดื่ม (ตามใบสั่ง)',
          brandRank: 5,
          isHawaii: false,
          qty350: 0,
          qty600: 0,
          qty1500: 0,
          qtyOther: trip.totalPacks,
          otherNoteMap: new Map<string, number>(),
          totalPacks: trip.totalPacks,
        });
      }

      const sortedBuckets = Array.from(brandBuckets.values()).sort((a, b) => {
        if (a.brandRank !== b.brandRank) return a.brandRank - b.brandRank;
        return a.brandLabel.localeCompare(b.brandLabel, 'th');
      });

      const truckUniqueKey = `${group.roundName}::${trip.tripId || slot.slotKey}`;

      sortedBuckets.forEach((b, brandIdx) => {
        const otherItemNotes = Array.from(b.otherNoteMap.entries()).map(
          ([label, qty]) => `${label} ×${qty.toLocaleString()}`
        );

        roundRows.push({
          rowKey: `${truckUniqueKey}::${b.brandKey}::${brandIdx}`,
          roundName: group.roundName,
          slotIndex: truckIdx + 1,
          vehicleName,
          vehiclePlate,
          ownershipLabel,
          driverName,
          orderRefs,
          customerRefs,
          brandKey: b.brandKey,
          brandLabel: b.brandLabel,
          brandRank: b.brandRank,
          isHawaii: b.isHawaii,
          qty350: b.qty350,
          qty600: b.qty600,
          qty1500: b.qty1500,
          qtyOther: b.qtyOther,
          otherItemNotes,
          totalPacks: b.totalPacks,
          isContinuationOfSameTruck: brandIdx > 0,
        });

        round350 += b.qty350;
        round600 += b.qty600;
        round1500 += b.qty1500;
        roundOther += b.qtyOther;
        roundPacks += b.totalPacks;
        if (b.isHawaii) roundHawaiiRows++;

        let grandBucket = grandBrandMap.get(b.brandKey);
        if (!grandBucket) {
          grandBucket = {
            brandKey: b.brandKey,
            brandLabel: b.brandLabel,
            brandRank: b.brandRank,
            isHawaii: b.isHawaii,
            truckKeys: new Set<string>(),
            qty350: 0,
            qty600: 0,
            qty1500: 0,
            qtyOther: 0,
            totalPacks: 0,
          };
          grandBrandMap.set(b.brandKey, grandBucket);
        }
        grandBucket.truckKeys.add(truckUniqueKey);
        grandBucket.qty350 += b.qty350;
        grandBucket.qty600 += b.qty600;
        grandBucket.qty1500 += b.qty1500;
        grandBucket.qtyOther += b.qtyOther;
        grandBucket.totalPacks += b.totalPacks;
      });
    });

    sections.push({
      roundName: group.roundName,
      roundIndex: group.roundIndex,
      truckCount: occupiedSlots.length,
      orderCount: roundOrders,
      hawaiiRowCount: roundHawaiiRows,
      rows: roundRows,
      subtotal: {
        qty350: round350,
        qty600: round600,
        qty1500: round1500,
        qtyOther: roundOther,
        totalPacks: roundPacks,
      },
    });

    totalTrucks += occupiedSlots.length;
    totalOrders += roundOrders;
    totalHawaiiRows += roundHawaiiRows;
    grand350 += round350;
    grand600 += round600;
    grand1500 += round1500;
    grandOther += roundOther;
    grandPacks += roundPacks;
  }

  const brandGrandTotals: SalesPickListBrandGrandRow[] = Array.from(grandBrandMap.values())
    .sort((a, b) => {
      if (a.brandRank !== b.brandRank) return a.brandRank - b.brandRank;
      return a.brandLabel.localeCompare(b.brandLabel, 'th');
    })
    .map((b) => ({
      brandKey: b.brandKey,
      brandLabel: b.brandLabel,
      brandRank: b.brandRank,
      isHawaii: b.isHawaii,
      truckCount: b.truckKeys.size,
      qty350: b.qty350,
      qty600: b.qty600,
      qty1500: b.qty1500,
      qtyOther: b.qtyOther,
      totalPacks: b.totalPacks,
    }));

  return {
    planDateLabel,
    selectedRounds,
    sections,
    brandGrandTotals,
    grandTotal: {
      roundCount: sections.length,
      truckCount: totalTrucks,
      orderCount: totalOrders,
      hawaiiRowCount: totalHawaiiRows,
      qty350: grand350,
      qty600: grand600,
      qty1500: grand1500,
      qtyOther: grandOther,
      totalPacks: grandPacks,
    },
  };
}

function formatQtyCell(val: number): string {
  return val > 0 ? val.toLocaleString() : '-';
}

export function buildSalesPickListHtml(
  dataset: SalesPickListDataset,
  preparerName?: string
): string {
  const now = new Date();
  const printedAt = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  const roundsHeaderLabel = dataset.sections.map((s) => s.roundName).join(' + ');
  const cleanPreparer = String(preparerName || '').trim();

  const sectionsHtml = dataset.sections
    .map((sec) => {
      const bodyRowsHtml =
        sec.rows.length === 0
          ? `<tr>
              <td colspan="9" class="empty-round-cell">
                ยังไม่มีออเดอร์จัดลงรถใน ${escapeHtml(sec.roundName)}
              </td>
            </tr>`
          : sec.rows
              .map((row) => {
                const rowClass = [
                  row.isHawaii ? 'row-hawaii' : '',
                  row.isContinuationOfSameTruck ? 'row-same-truck' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                const refLine =
                  row.customerRefs.length > 0
                    ? `${row.orderRefs.map((n) => `#${n}`).join(', ')} · ${row.customerRefs.join(', ')}`
                    : row.orderRefs.map((n) => `#${n}`).join(', ');

                const otherNotesHtml =
                  row.otherItemNotes.length > 0
                    ? `<div class="other-subnote">${escapeHtml(row.otherItemNotes.join(', '))}</div>`
                    : '';

                return `<tr class="${rowClass}">
                  <td class="col-idx">${row.isContinuationOfSameTruck ? '↳' : row.slotIndex}</td>
                  <td class="col-vehicle">
                    <div class="vehicle-main">${escapeHtml(row.vehicleName)}</div>
                    ${refLine ? `<div class="vehicle-sub">${escapeHtml(refLine)}</div>` : ''}
                  </td>
                  <td class="col-plate">${escapeHtml(row.vehiclePlate)}</td>
                  <td class="col-brand">
                    ${
                      row.isHawaii
                        ? `<span class="hawaii-tag">ฮาวาย</span> <strong class="brand-hawaii">${escapeHtml(row.brandLabel)}</strong>`
                        : `<span class="brand-normal">${escapeHtml(row.brandLabel)}</span>`
                    }
                    ${otherNotesHtml}
                  </td>
                  <td class="col-num">${formatQtyCell(row.qty350)}</td>
                  <td class="col-num">${formatQtyCell(row.qty600)}</td>
                  <td class="col-num">${formatQtyCell(row.qty1500)}</td>
                  <td class="col-num">${formatQtyCell(row.qtyOther)}</td>
                  <td class="col-total">${row.totalPacks.toLocaleString()}</td>
                </tr>`;
              })
              .join('\n');

      return `<section class="round-section">
        <div class="round-bar">
          <div class="round-bar-title">
            <span class="round-marker">■</span>
            <span>${escapeHtml(sec.roundName)}</span>
          </div>
          <div class="round-bar-meta">
            รถขนส่ง <strong>${sec.truckCount.toLocaleString()}</strong> คัน ·
            ออเดอร์ <strong>${sec.orderCount.toLocaleString()}</strong> รายการ ·
            รวม <strong>${sec.subtotal.totalPacks.toLocaleString()}</strong> แพค${
              sec.hawaiiRowCount > 0
                ? ` · <span class="round-hawaii-note">น้ำฮาวาย ${sec.hawaiiRowCount} แถว</span>`
                : ''
            }
          </div>
        </div>
        <table class="pick-table">
          <thead>
            <tr>
              <th class="col-idx">#</th>
              <th class="col-vehicle">ชื่อรถขนส่ง / คนขับ (อ้างอิงออเดอร์)</th>
              <th class="col-plate">ทะเบียนรถ</th>
              <th class="col-brand">ยี่ห้อน้ำ</th>
              <th class="col-num">350ml</th>
              <th class="col-num">600ml</th>
              <th class="col-num">1500ml</th>
              <th class="col-num">อื่นๆ</th>
              <th class="col-total">รวมแพค</th>
            </tr>
          </thead>
          <tbody>
            ${bodyRowsHtml}
          </tbody>
          ${
            sec.rows.length > 0
              ? `<tfoot>
                  <tr class="round-subtotal-row">
                    <td colspan="4" class="subtotal-label">รวม ${escapeHtml(sec.roundName)} (${sec.truckCount.toLocaleString()} คัน)</td>
                    <td class="col-num">${formatQtyCell(sec.subtotal.qty350)}</td>
                    <td class="col-num">${formatQtyCell(sec.subtotal.qty600)}</td>
                    <td class="col-num">${formatQtyCell(sec.subtotal.qty1500)}</td>
                    <td class="col-num">${formatQtyCell(sec.subtotal.qtyOther)}</td>
                    <td class="col-total">${sec.subtotal.totalPacks.toLocaleString()}</td>
                  </tr>
                </tfoot>`
              : ''
          }
        </table>
      </section>`;
    })
    .join('\n');

  const grandBrandRowsHtml = dataset.brandGrandTotals
    .map((b) => {
      return `<tr class="${b.isHawaii ? 'row-hawaii' : ''}">
        <td class="col-grand-brand">
          ${
            b.isHawaii
              ? `<span class="hawaii-tag">ฮาวาย</span> <strong class="brand-hawaii">${escapeHtml(b.brandLabel)}</strong>`
              : `<strong>${escapeHtml(b.brandLabel)}</strong>`
          }
        </td>
        <td class="col-num">${b.truckCount.toLocaleString()} คัน</td>
        <td class="col-num">${formatQtyCell(b.qty350)}</td>
        <td class="col-num">${formatQtyCell(b.qty600)}</td>
        <td class="col-num">${formatQtyCell(b.qty1500)}</td>
        <td class="col-num">${formatQtyCell(b.qtyOther)}</td>
        <td class="col-total">${b.totalPacks.toLocaleString()}</td>
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ใบ Pick List แผนจัดส่งงานเซลล์ — ${escapeHtml(dataset.planDateLabel)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 9mm 10mm 10mm 10mm;
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #000000;
      font-family: "Sarabun", "Noto Sans Thai", "Tahoma", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 11px;
      line-height: 1.35;
    }

    .doc-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 7px;
      border-bottom: 2px solid #000000;
      margin-bottom: 8px;
    }

    .doc-header-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .doc-title {
      font-size: 15px;
      font-weight: 800;
      color: #000000;
      letter-spacing: -0.01em;
    }

    .doc-subtitle {
      font-size: 10.5px;
      color: #1F2937;
      margin-top: 2px;
    }

    .doc-header-right {
      text-align: right;
      font-size: 10.5px;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .doc-date-main {
      font-size: 12.5px;
      font-weight: 800;
      color: #000000;
    }

    .legend-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 4px 8px;
      border: 1px solid #9CA3AF;
      background: #F9FAFB;
      margin-bottom: 10px;
      font-size: 10px;
    }

    .legend-swatch-wrap {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 700;
    }

    .legend-swatch {
      display: inline-block;
      width: 24px;
      height: 12px;
      background: #E5E7EB !important;
      border: 1px solid #6B7280;
      vertical-align: middle;
    }

    .round-section {
      margin-bottom: 11px;
    }

    .round-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 8px;
      background: #111827 !important;
      color: #FFFFFF !important;
      font-size: 11px;
      font-weight: 700;
      page-break-after: avoid;
      break-after: avoid;
    }

    .round-bar-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      font-weight: 800;
    }

    .round-marker {
      font-size: 9px;
      opacity: 0.9;
    }

    .round-bar-meta {
      font-size: 10.5px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
    }

    .round-hawaii-note {
      display: inline-block;
      padding: 0 5px;
      background: #E5E7EB !important;
      color: #000000 !important;
      font-weight: 800;
      border-radius: 2px;
    }

    .pick-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-variant-numeric: tabular-nums;
    }

    .pick-table th,
    .pick-table td {
      border: 1px solid #4B5563;
      padding: 4px 6px;
      vertical-align: middle;
      word-wrap: break-word;
    }

    .pick-table thead th {
      background: #F3F4F6 !important;
      color: #000000;
      font-weight: 800;
      font-size: 10.5px;
      text-align: center;
    }

    .pick-table thead th.col-vehicle,
    .pick-table thead th.col-brand {
      text-align: left;
    }

    .pick-table tbody tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .pick-table tbody tr.row-hawaii,
    .grand-table tbody tr.row-hawaii {
      background-color: #E5E7EB !important;
    }

    .pick-table tbody tr.row-hawaii td,
    .grand-table tbody tr.row-hawaii td {
      background-color: #E5E7EB !important;
      color: #000000 !important;
    }

    .pick-table tbody tr.row-same-truck td {
      border-top-style: dashed;
    }

    .col-idx {
      width: 34px;
      text-align: center;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    .col-vehicle {
      width: 28%;
      text-align: left;
    }

    .col-plate {
      width: 13%;
      text-align: center;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    .col-brand {
      width: 21%;
      text-align: left;
    }

    .col-num {
      width: 7.5%;
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 600;
      font-size: 11px;
    }

    .col-total {
      width: 8.5%;
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 800;
      font-size: 11.5px;
    }

    .vehicle-main {
      font-weight: 700;
      color: #000000;
      line-height: 1.25;
    }

    .vehicle-sub {
      font-size: 9.5px;
      color: #374151;
      margin-top: 1px;
      line-height: 1.2;
    }

    .hawaii-tag {
      display: inline-block;
      padding: 0 4px;
      border: 1px solid #000000;
      background: #FFFFFF !important;
      color: #000000 !important;
      font-size: 9px;
      font-weight: 800;
      line-height: 1.35;
      border-radius: 2px;
      vertical-align: middle;
    }

    .brand-hawaii {
      font-weight: 800;
      color: #000000;
    }

    .brand-normal {
      font-weight: 600;
      color: #111827;
    }

    .other-subnote {
      font-size: 9px;
      color: #374151;
      margin-top: 1px;
    }

    .empty-round-cell {
      text-align: center;
      padding: 10px;
      color: #6B7280;
      font-style: italic;
    }

    .round-subtotal-row td {
      background: #F9FAFB !important;
      font-weight: 800;
      border-top: 1.5px solid #111827;
    }

    .subtotal-label {
      text-align: right;
      padding-right: 10px !important;
      font-size: 10.5px;
    }

    .grand-summary-block {
      margin-top: 12px;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .grand-title {
      padding: 5px 8px;
      background: #000000 !important;
      color: #FFFFFF !important;
      font-size: 11.5px;
      font-weight: 800;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .grand-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-variant-numeric: tabular-nums;
    }

    .grand-table th,
    .grand-table td {
      border: 1px solid #374151;
      padding: 5px 7px;
      vertical-align: middle;
    }

    .grand-table thead th {
      background: #F3F4F6 !important;
      font-weight: 800;
      font-size: 10.5px;
      text-align: right;
    }

    .grand-table thead th.col-grand-brand {
      text-align: left;
    }

    .col-grand-brand {
      width: 48%;
      text-align: left;
    }

    .grand-total-row td {
      background: #F3F4F6 !important;
      border-top: 2px solid #000000;
      font-weight: 800;
      font-size: 11.5px;
    }

    .sig-section {
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #9CA3AF;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .sig-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
    }

    .sig-box {
      text-align: center;
      font-size: 10.5px;
      line-height: 1.5;
    }

    .sig-role {
      font-weight: 800;
      color: #000000;
    }

    .print-footer-stamp {
      margin-top: 6px;
      text-align: right;
      font-size: 9.5px;
      color: #374151;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <div class="doc-header-left">
      ${TOTAL_EMBLEM_SVG}
      <div>
        <div class="doc-title">ใบจัดสินค้าขึ้นรถ (PICK LIST) — แผนจัดส่งงานเซลล์</div>
        <div class="doc-subtitle">
          รอบที่เลือกพิมพ์: <strong>${escapeHtml(roundsHeaderLabel)}</strong> ·
          รวม <strong>${dataset.grandTotal.truckCount.toLocaleString()}</strong> คัน ·
          <strong>${dataset.grandTotal.orderCount.toLocaleString()}</strong> ออเดอร์ ·
          <strong>${dataset.grandTotal.totalPacks.toLocaleString()}</strong> แพค
        </div>
      </div>
    </div>
    <div class="doc-header-right">
      <div class="doc-date-main">วันที่จัดส่ง: ${escapeHtml(dataset.planDateLabel)}</div>
      <div>พิมพ์เมื่อ: ${escapeHtml(printedAt)} น.</div>
    </div>
  </header>

  <div class="legend-bar">
    <span class="legend-swatch-wrap">
      <span class="legend-swatch"></span>
      <span>แถวไฮไลท์สีเทาอ่อน + ป้าย [ฮาวาย] = น้ำฮาวาย (Hawaii) กรุณาแยกจัดสินค้าให้ตรงยี่ห้อ</span>
    </span>
    <span>
      จำนวนน้ำฮาวายในชุดนี้: <strong>${dataset.grandTotal.hawaiiRowCount.toLocaleString()}</strong> รายการ
    </span>
  </div>

  ${sectionsHtml}

  <div class="grand-summary-block">
    <div class="grand-title">
      <span>สรุปยอดเบิกน้ำรวมทั้งหมดท้ายใบ (${escapeHtml(roundsHeaderLabel)})</span>
      <span>${dataset.grandTotal.roundCount} รอบ · ${dataset.grandTotal.truckCount.toLocaleString()} คัน · ${dataset.grandTotal.totalPacks.toLocaleString()} แพค</span>
    </div>
    <table class="grand-table">
      <thead>
        <tr>
          <th class="col-grand-brand">ยี่ห้อน้ำ</th>
          <th class="col-num">จำนวนรถ</th>
          <th class="col-num">350ml</th>
          <th class="col-num">600ml</th>
          <th class="col-num">1500ml</th>
          <th class="col-num">อื่นๆ</th>
          <th class="col-total">รวมแพค</th>
        </tr>
      </thead>
      <tbody>
        ${
          grandBrandRowsHtml ||
          `<tr><td colspan="7" class="empty-round-cell">ไม่มีรายการสินค้าในรอบที่เลือก</td></tr>`
        }
      </tbody>
      <tfoot>
        <tr class="grand-total-row">
          <td class="col-grand-brand">รวมสุทธิทั้งชุด (${dataset.grandTotal.truckCount.toLocaleString()} คัน)</td>
          <td class="col-num">${dataset.grandTotal.truckCount.toLocaleString()} คัน</td>
          <td class="col-num">${formatQtyCell(dataset.grandTotal.qty350)}</td>
          <td class="col-num">${formatQtyCell(dataset.grandTotal.qty600)}</td>
          <td class="col-num">${formatQtyCell(dataset.grandTotal.qty1500)}</td>
          <td class="col-num">${formatQtyCell(dataset.grandTotal.qtyOther)}</td>
          <td class="col-total">${dataset.grandTotal.totalPacks.toLocaleString()}</td>
        </tr>
      </tfoot>
    </table>

    <div class="sig-section">
      <div class="sig-grid">
        <div class="sig-box">
          <div>ลงชื่อ .......................................................</div>
          <div class="sig-role">ผู้จัดทำแผนจัดส่ง</div>
          <div>(${escapeHtml(cleanPreparer || '.............................................')})</div>
        </div>
        <div class="sig-box">
          <div>ลงชื่อ .......................................................</div>
          <div class="sig-role">ผู้จัดสินค้า / หัวหน้าคลัง</div>
          <div>(วันที่ ....... / ....... / .......)</div>
        </div>
        <div class="sig-box">
          <div>ลงชื่อ .......................................................</div>
          <div class="sig-role">ผู้ตรวจสอบก่อนปล่อยรถ</div>
          <div>(วันที่ ....... / ....... / .......)</div>
        </div>
      </div>
      <div class="print-footer-stamp">
        TOTAL Solution · Pick List แผนจัดส่งงานเซลล์ · พิมพ์ ${escapeHtml(printedAt)} · A4 แนวนอน
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Prints the consolidated Sales Delivery Plan Pick List via a hidden iframe (no window.open popup).
 */
export async function printSalesDeliveryPickList(
  params: SalesPickListPrintParams
): Promise<SalesPickListDataset> {
  const dataset = buildSalesPickListDataset(params);
  const fullHtml = buildSalesPickListHtml(dataset, params.preparerName);

  await new Promise<void>((resolve, reject) => {
    const iframeId = 'iora-sales-picklist-print-iframe';
    const existing = document.getElementById(iframeId);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    const iframe = document.createElement('iframe');
    iframe.id = iframeId;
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
      reject(new Error('ไม่สามารถเปิดหน้าต่างสำหรับสั่งพิมพ์ใบ Pick List ได้'));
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
          new Promise<void>((r) => window.setTimeout(r, 1200)),
        ])
      : Promise.resolve();

    void fontWait.then(() => {
      window.setTimeout(triggerPrint, 120);
    });
  });

  return dataset;
}
