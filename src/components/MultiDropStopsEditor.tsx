import React, { useMemo, useState } from 'react';
import {
  Customer,
  FreebieItem,
  MultiDropPaymentMode,
  Order,
  OrderDeliveryStop,
  OrderItem,
} from '../types';
import {
  buildMultiDropStopOrderNumber,
  computeMultiDropStopCollections,
  extractThaiPostalCodeFromText,
} from '../utils/onlineOrderCsv';
import {
  getOffsetThailandDateIso,
  getTodayThailandDateIso,
} from '../utils/dateUtils';
import {
  AlertCircle,
  Banknote,
  Building2,
  Calendar,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  MapPin,
  Minus,
  Navigation,
  Package,
  Phone,
  Plus,
  Search,
  Split,
  Trash2,
  User,
  Wallet,
} from 'lucide-react';

export type StopTimeSlot = 'anytime' | 'morning' | 'afternoon' | 'custom';

export interface MultiDropStopDraft {
  id: string;
  recipientName: string;
  recipientPhone: string;
  address: string;
  latitude?: number;
  longitude?: number;
  mapsUrl?: string;
  deliveryDate: string; // YYYY-MM-DD
  timeSlot: StopTimeSlot;
  customTime: string;
  itemQtyById: Record<string, number>;
  freebieQtyById: Record<string, number>;
  note: string;
  existingStopOrderNumber?: string;
  existingStatus?: OrderDeliveryStop['status'];
  existingDriver?: string;
  existingVehicle?: string;
  existingPlanDate?: string;
}

export function formatStopRequestedDeliveryDate(
  dateIso: string,
  timeSlot: StopTimeSlot,
  customTime?: string
): string {
  const cleanDate = String(dateIso || '').trim();
  if (!cleanDate) return 'ตามรอบปกติ';
  let slotText = '';
  if (timeSlot === 'morning') slotText = ' (ช่วงเช้า 08:30 - 12:00)';
  else if (timeSlot === 'afternoon') slotText = ' (ช่วงบ่าย 13:00 - 17:00)';
  else if (timeSlot === 'custom' && String(customTime || '').trim()) {
    slotText = ` (เวลา ${String(customTime || '').trim()} น.)`;
  }
  return `${cleanDate}${slotText}`;
}

export function parseStopRequestedDeliveryDate(
  raw?: string,
  fallbackDate?: string
): { deliveryDate: string; timeSlot: StopTimeSlot; customTime: string } {
  const text = String(raw || '').trim();
  const dateMatch = text.match(/(\d{4}-\d{2}-\d{2})/);
  const deliveryDate = dateMatch ? dateMatch[1] : fallbackDate || getOffsetThailandDateIso(1);
  if (text.includes('ช่วงเช้า')) {
    return { deliveryDate, timeSlot: 'morning', customTime: '' };
  }
  if (text.includes('ช่วงบ่าย')) {
    return { deliveryDate, timeSlot: 'afternoon', customTime: '' };
  }
  const timeMatch = text.match(/เวลา\s*([\d:]+)/);
  if (timeMatch) {
    return { deliveryDate, timeSlot: 'custom', customTime: timeMatch[1] };
  }
  return { deliveryDate, timeSlot: 'anytime', customTime: '' };
}

export function extractCoordsFromMapsUrl(url?: string): { lat?: number; lng?: number } {
  const raw = String(url || '').trim();
  if (!raw) return {};
  const patterns = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
  }
  return {};
}

export function createInitialMultiDropDrafts(
  primary: {
    name: string;
    phone: string;
    address: string;
    latitude?: number;
    longitude?: number;
    mapsUrl?: string;
  },
  defaultDate: string,
  parentItems: OrderItem[],
  parentFreebies: FreebieItem[]
): MultiDropStopDraft[] {
  const safeDate = defaultDate || getOffsetThailandDateIso(1);
  const stop1Items: Record<string, number> = {};
  const stop2Items: Record<string, number> = {};
  for (const item of parentItems) {
    const total = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const half1 = Math.ceil(total / 2);
    const half2 = Math.max(0, total - half1);
    stop1Items[item.id] = half1;
    stop2Items[item.id] = half2;
  }

  const stop1Freebies: Record<string, number> = {};
  const stop2Freebies: Record<string, number> = {};
  for (const fb of parentFreebies) {
    if (!String(fb.name || '').trim()) continue;
    const total = Math.max(0, Math.floor(Number(fb.quantity) || 0));
    const half1 = Math.ceil(total / 2);
    const half2 = Math.max(0, total - half1);
    stop1Freebies[fb.id] = half1;
    stop2Freebies[fb.id] = half2;
  }

  const baseTs = Date.now();
  return [
    {
      id: `stop-draft-1-${baseTs}`,
      recipientName: primary.name || '',
      recipientPhone: primary.phone || '',
      address: primary.address || '',
      latitude: primary.latitude,
      longitude: primary.longitude,
      mapsUrl: primary.mapsUrl || '',
      deliveryDate: safeDate,
      timeSlot: 'anytime',
      customTime: '',
      itemQtyById: stop1Items,
      freebieQtyById: stop1Freebies,
      note: '',
    },
    {
      id: `stop-draft-2-${baseTs + 1}`,
      recipientName: primary.name || '',
      recipientPhone: primary.phone || '',
      address: '',
      latitude: undefined,
      longitude: undefined,
      mapsUrl: '',
      deliveryDate: safeDate,
      timeSlot: 'anytime',
      customTime: '',
      itemQtyById: stop2Items,
      freebieQtyById: stop2Freebies,
      note: '',
    },
  ];
}

export function hydrateMultiDropDraftsFromOrder(
  editingOrder: Order,
  hydratedItems: OrderItem[],
  hydratedFreebies: FreebieItem[],
  fallbackDate: string
): MultiDropStopDraft[] {
  const rawStops = editingOrder.deliveryStops || [];
  if (rawStops.length < 2) return [];

  const findParentItemId = (stopItem: OrderItem): string | undefined => {
    const byId = hydratedItems.find((p) => p.id === stopItem.id);
    if (byId) return byId.id;
    const byProductIdAndPrice = hydratedItems.find(
      (p) =>
        p.productId &&
        stopItem.productId &&
        p.productId === stopItem.productId &&
        Math.abs((p.unitPrice || 0) - (stopItem.unitPrice || 0)) < 0.01
    );
    if (byProductIdAndPrice) return byProductIdAndPrice.id;
    const normName = String(stopItem.name || '').trim().toLowerCase();
    const byNameAndPrice = hydratedItems.find(
      (p) =>
        String(p.name || '').trim().toLowerCase() === normName &&
        Math.abs((p.unitPrice || 0) - (stopItem.unitPrice || 0)) < 0.01
    );
    if (byNameAndPrice) return byNameAndPrice.id;
    return hydratedItems.find((p) => String(p.name || '').trim().toLowerCase() === normName)?.id;
  };

  const findParentFreebieId = (stopFb: FreebieItem): string | undefined => {
    const byId = hydratedFreebies.find((p) => p.id === stopFb.id);
    if (byId) return byId.id;
    const normName = String(stopFb.name || '').trim().toLowerCase();
    return hydratedFreebies.find((p) => String(p.name || '').trim().toLowerCase() === normName)?.id;
  };

  return rawStops.map((stop, idx) => {
    const parsedDate = parseStopRequestedDeliveryDate(
      stop.requestedDeliveryDate || stop.deliveryPlanDate,
      fallbackDate
    );
    const itemQtyById: Record<string, number> = {};
    for (const stItem of stop.items || []) {
      const parentId = findParentItemId(stItem);
      if (parentId) {
        itemQtyById[parentId] = (itemQtyById[parentId] || 0) + Math.max(0, Math.floor(Number(stItem.quantity) || 0));
      }
    }
    const freebieQtyById: Record<string, number> = {};
    for (const stFb of stop.freebies || []) {
      const parentId = findParentFreebieId(stFb);
      if (parentId) {
        freebieQtyById[parentId] = (freebieQtyById[parentId] || 0) + Math.max(0, Math.floor(Number(stFb.quantity) || 0));
      }
    }

    return {
      id: stop.id || `stop-edit-${idx + 1}-${Date.now()}`,
      recipientName: stop.recipientName || editingOrder.customerName || '',
      recipientPhone: stop.recipientPhone || editingOrder.customerPhone || '',
      address: stop.address || '',
      latitude: stop.latitude,
      longitude: stop.longitude,
      mapsUrl: stop.mapsUrl || '',
      deliveryDate: parsedDate.deliveryDate,
      timeSlot: parsedDate.timeSlot,
      customTime: parsedDate.customTime,
      itemQtyById,
      freebieQtyById,
      note: stop.note || '',
      existingStopOrderNumber: stop.stopOrderNumber,
      existingStatus: stop.status,
      existingDriver: stop.deliveryDriverName,
      existingVehicle: stop.deliveryVehicle,
      existingPlanDate: stop.deliveryPlanDate,
    };
  });
}

export function buildOrderDeliveryStopsFromDrafts(
  drafts: MultiDropStopDraft[],
  parentOrderNumber: string,
  cleanedItems: OrderItem[],
  cleanedFreebies: FreebieItem[],
  orderDiscount: number,
  paymentCollectionMode: MultiDropPaymentMode,
  lumpSumStopNumber: number
): OrderDeliveryStop[] {
  const safeCollector = Math.min(Math.max(1, lumpSumStopNumber || 1), Math.max(1, drafts.length));

  const rawStops: OrderDeliveryStop[] = drafts.map((draft, idx) => {
    const stopNumber = idx + 1;
    const stopItems: OrderItem[] = [];
    for (const item of cleanedItems) {
      const qty = Math.max(0, Math.floor(Number(draft.itemQtyById[item.id]) || 0));
      if (qty > 0) {
        stopItems.push({
          ...item,
          id: `${item.id}-s${stopNumber}`,
          quantity: qty,
          subtotal: qty * item.unitPrice,
        });
      }
    }

    const stopFreebies: FreebieItem[] = [];
    for (const fb of cleanedFreebies) {
      const qty = Math.max(0, Math.floor(Number(draft.freebieQtyById[fb.id]) || 0));
      if (qty > 0) {
        stopFreebies.push({
          ...fb,
          id: `${fb.id}-s${stopNumber}`,
          quantity: qty,
        });
      }
    }

    const cleanAddr = String(draft.address || '').trim();
    const extracted = extractCoordsFromMapsUrl(draft.mapsUrl);
    const lat = draft.latitude ?? extracted.lat;
    const lng = draft.longitude ?? extracted.lng;
    let finalMapsUrl = String(draft.mapsUrl || '').trim();
    if (!finalMapsUrl && typeof lat === 'number' && typeof lng === 'number') {
      finalMapsUrl = `https://maps.google.com/?q=${lat},${lng}`;
    } else if (!finalMapsUrl && cleanAddr) {
      finalMapsUrl = `https://maps.google.com/?q=${encodeURIComponent(cleanAddr)}`;
    }

    return {
      id: draft.id || `stop-${stopNumber}`,
      stopNumber,
      stopOrderNumber:
        parentOrderNumber
          ? buildMultiDropStopOrderNumber(parentOrderNumber, stopNumber)
          : draft.existingStopOrderNumber || `STOP-D${stopNumber}`,
      recipientName: String(draft.recipientName || '').trim(),
      recipientPhone: String(draft.recipientPhone || '').trim(),
      address: cleanAddr,
      latitude: lat,
      longitude: lng,
      mapsUrl: finalMapsUrl,
      requestedDeliveryDate: formatStopRequestedDeliveryDate(
        draft.deliveryDate,
        draft.timeSlot,
        draft.customTime
      ),
      items: stopItems,
      freebies: stopFreebies,
      collectAmount: 0,
      isPaymentCollector: paymentCollectionMode === 'split' || stopNumber === safeCollector,
      note: String(draft.note || '').trim() || undefined,
      status: draft.existingStatus || 'pending',
      deliveryDriverName: draft.existingDriver,
      deliveryVehicle: draft.existingVehicle,
      deliveryPlanDate: draft.deliveryDate,
    };
  });

  const computed = computeMultiDropStopCollections(
    rawStops,
    orderDiscount,
    paymentCollectionMode,
    safeCollector
  );

  return rawStops.map((stop, idx) => ({
    ...stop,
    collectAmount: computed[idx]?.collectAmount ?? 0,
    isPaymentCollector: computed[idx]?.isPaymentCollector ?? true,
  }));
}

export function validateMultiDropDrafts(
  drafts: MultiDropStopDraft[],
  parentItems: OrderItem[],
  parentFreebies: FreebieItem[],
  requirePostalCode?: boolean
): { valid: boolean; error?: string } {
  if (drafts.length < 2) {
    return { valid: false, error: 'การจัดส่งหลายจุดต้องระบุอย่างน้อย 2 จุดจัดส่ง' };
  }

  const validFreebies = parentFreebies.filter((fb) => String(fb.name || '').trim().length > 0 && fb.quantity > 0);

  for (let i = 0; i < drafts.length; i++) {
    const stop = drafts[i];
    const stopNo = i + 1;
    if (!String(stop.deliveryDate || '').trim()) {
      return { valid: false, error: `กรุณาระบุวันที่จัดส่งของจุดที่ ${stopNo}` };
    }
    const addr = String(stop.address || '').trim();
    if (!addr) {
      return { valid: false, error: `กรุณาระบุที่อยู่จัดส่งของจุดที่ ${stopNo}` };
    }
    if (requirePostalCode) {
      const zip = extractThaiPostalCodeFromText(addr);
      if (!/^[1-9]\d{4}$/.test(zip)) {
        return {
          valid: false,
          error: `กรุณาระบุรหัสไปรษณีย์ 5 หลักในที่อยู่ของจุดที่ ${stopNo} เพื่อให้ระบบจัดสายรถได้อัตโนมัติ`,
        };
      }
    }
    const stopItemUnits = parentItems.reduce(
      (sum, it) => sum + Math.max(0, Math.floor(Number(stop.itemQtyById[it.id]) || 0)),
      0
    );
    const stopFreebieUnits = validFreebies.reduce(
      (sum, fb) => sum + Math.max(0, Math.floor(Number(stop.freebieQtyById[fb.id]) || 0)),
      0
    );
    if (stopItemUnits + stopFreebieUnits <= 0) {
      return {
        valid: false,
        error: `จุดจัดส่งที่ ${stopNo} ยังไม่ได้จัดสรรสินค้าหรือของแถม กรุณาระบุจำนวนอย่างน้อย 1 รายการ`,
      };
    }
  }

  for (const item of parentItems) {
    const expected = Math.max(0, Math.floor(Number(item.quantity) || 0));
    const allocated = drafts.reduce(
      (sum, st) => sum + Math.max(0, Math.floor(Number(st.itemQtyById[item.id]) || 0)),
      0
    );
    if (allocated !== expected) {
      const diff = expected - allocated;
      return {
        valid: false,
        error:
          diff > 0
            ? `สินค้า "${item.name}" ยังจัดสรรไม่ครบ (ขาดอีก ${diff} ${item.unit || 'แพค'} จากทั้งหมด ${expected})`
            : `สินค้า "${item.name}" จัดสรรเกินจำนวนสั่งซื้อ (เกินมา ${Math.abs(diff)} ${item.unit || 'แพค'} จากทั้งหมด ${expected})`,
      };
    }
  }

  for (const fb of validFreebies) {
    const expected = Math.max(0, Math.floor(Number(fb.quantity) || 0));
    const allocated = drafts.reduce(
      (sum, st) => sum + Math.max(0, Math.floor(Number(st.freebieQtyById[fb.id]) || 0)),
      0
    );
    if (allocated !== expected) {
      const diff = expected - allocated;
      return {
        valid: false,
        error:
          diff > 0
            ? `สินค้าแถม "${fb.name}" ยังจัดสรรไม่ครบ (ขาดอีก ${diff} ${fb.unit || 'แพค'} จากทั้งหมด ${expected})`
            : `สินค้าแถม "${fb.name}" จัดสรรเกินจำนวนที่กำหนด (เกินมา ${Math.abs(diff)} ${fb.unit || 'แพค'} จากทั้งหมด ${expected})`,
      };
    }
  }

  return { valid: true };
}

interface MultiDropStopsEditorProps {
  deliveryMode: 'single' | 'multi_drop';
  onDeliveryModeChange: (mode: 'single' | 'multi_drop') => void;
  paymentCollectionMode: MultiDropPaymentMode;
  onPaymentCollectionModeChange: (mode: MultiDropPaymentMode) => void;
  lumpSumStopNumber: number;
  onLumpSumStopNumberChange: (stopNo: number) => void;
  stops: MultiDropStopDraft[];
  onStopsChange: (stops: MultiDropStopDraft[]) => void;
  parentItems: OrderItem[];
  parentFreebies: FreebieItem[];
  parentDiscount: number;
  paymentMethod: 'transfer' | 'cash';
  primaryCustomer: {
    name: string;
    phone: string;
    address: string;
    latitude?: number;
    longitude?: number;
    mapsUrl?: string;
  };
  defaultDeliveryDate: string;
  customers?: Customer[];
  requirePostalCode?: boolean;
}

export const MultiDropStopsEditor: React.FC<MultiDropStopsEditorProps> = ({
  deliveryMode,
  onDeliveryModeChange,
  paymentCollectionMode,
  onPaymentCollectionModeChange,
  lumpSumStopNumber,
  onLumpSumStopNumberChange,
  stops,
  onStopsChange,
  parentItems,
  parentFreebies,
  parentDiscount,
  paymentMethod,
  primaryCustomer,
  defaultDeliveryDate,
  customers = [],
  requirePostalCode = false,
}) => {
  const [customerPickerStopId, setCustomerPickerStopId] = useState<string | null>(null);
  const [customerSearchText, setCustomerSearchText] = useState('');

  const validItems = useMemo(
    () => parentItems.filter((it) => String(it.name || '').trim().length > 0 && it.quantity > 0),
    [parentItems]
  );
  const validFreebies = useMemo(
    () => parentFreebies.filter((fb) => String(fb.name || '').trim().length > 0 && fb.quantity > 0),
    [parentFreebies]
  );

  // Live allocation balance per item & freebie
  const itemAllocatedMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of validItems) {
      map[item.id] = stops.reduce(
        (sum, st) => sum + Math.max(0, Math.floor(Number(st.itemQtyById[item.id]) || 0)),
        0
      );
    }
    return map;
  }, [stops, validItems]);

  const freebieAllocatedMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const fb of validFreebies) {
      map[fb.id] = stops.reduce(
        (sum, st) => sum + Math.max(0, Math.floor(Number(st.freebieQtyById[fb.id]) || 0)),
        0
      );
    }
    return map;
  }, [stops, validFreebies]);

  const allocationSummary = useMemo(() => {
    const totalExpectedItems = validItems.reduce((s, it) => s + Math.floor(it.quantity || 0), 0);
    const totalAllocatedItems = validItems.reduce((s, it) => s + (itemAllocatedMap[it.id] || 0), 0);
    const totalExpectedFreebies = validFreebies.reduce((s, fb) => s + Math.floor(fb.quantity || 0), 0);
    const totalAllocatedFreebies = validFreebies.reduce((s, fb) => s + (freebieAllocatedMap[fb.id] || 0), 0);

    const allItemsExact = validItems.every(
      (it) => (itemAllocatedMap[it.id] || 0) === Math.floor(it.quantity || 0)
    );
    const allFreebiesExact = validFreebies.every(
      (fb) => (freebieAllocatedMap[fb.id] || 0) === Math.floor(fb.quantity || 0)
    );

    return {
      totalExpected: totalExpectedItems + totalExpectedFreebies,
      totalAllocated: totalAllocatedItems + totalAllocatedFreebies,
      isComplete: validItems.length > 0 && allItemsExact && allFreebiesExact,
    };
  }, [validItems, validFreebies, itemAllocatedMap, freebieAllocatedMap]);

  // Live payment preview per stop
  const stopCollections = useMemo(() => {
    const pseudoStops = stops.map((draft, idx) => ({
      stopNumber: idx + 1,
      items: validItems
        .map((it) => {
          const qty = Math.max(0, Math.floor(Number(draft.itemQtyById[it.id]) || 0));
          return { ...it, quantity: qty, subtotal: qty * (Number(it.unitPrice) || 0) };
        })
        .filter((it) => it.quantity > 0),
    }));
    return computeMultiDropStopCollections(
      pseudoStops,
      parentDiscount,
      paymentCollectionMode,
      lumpSumStopNumber
    );
  }, [stops, validItems, parentDiscount, paymentCollectionMode, lumpSumStopNumber]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearchText.trim().toLowerCase();
    const list = customers.filter((c) => c && c.name);
    if (!q) return list.slice(0, 20);
    return list
      .filter(
        (c) =>
          String(c.name || '').toLowerCase().includes(q) ||
          String(c.phone || '').toLowerCase().includes(q) ||
          String(c.address || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [customers, customerSearchText]);

  const handleToggleMode = (mode: 'single' | 'multi_drop') => {
    if (mode === deliveryMode) return;
    if (mode === 'multi_drop' && stops.length < 2) {
      const initialized = createInitialMultiDropDrafts(
        primaryCustomer,
        defaultDeliveryDate,
        validItems,
        validFreebies
      );
      onStopsChange(initialized);
    }
    onDeliveryModeChange(mode);
  };

  const handleUpdateStop = (stopId: string, patch: Partial<MultiDropStopDraft>) => {
    onStopsChange(stops.map((st) => (st.id === stopId ? { ...st, ...patch } : st)));
  };

  const handleUpdateStopItemQty = (stopId: string, itemId: string, nextQty: number) => {
    const safeQty = Math.max(0, Math.floor(Number(nextQty) || 0));
    onStopsChange(
      stops.map((st) =>
        st.id === stopId
          ? { ...st, itemQtyById: { ...st.itemQtyById, [itemId]: safeQty } }
          : st
      )
    );
  };

  const handleUpdateStopFreebieQty = (stopId: string, fbId: string, nextQty: number) => {
    const safeQty = Math.max(0, Math.floor(Number(nextQty) || 0));
    onStopsChange(
      stops.map((st) =>
        st.id === stopId
          ? { ...st, freebieQtyById: { ...st.freebieQtyById, [fbId]: safeQty } }
          : st
      )
    );
  };

  const handleAddStop = () => {
    const lastDate = stops[stops.length - 1]?.deliveryDate || defaultDeliveryDate || getOffsetThailandDateIso(1);
    const newStop: MultiDropStopDraft = {
      id: `stop-draft-${stops.length + 1}-${Date.now()}`,
      recipientName: primaryCustomer.name || '',
      recipientPhone: primaryCustomer.phone || '',
      address: '',
      latitude: undefined,
      longitude: undefined,
      mapsUrl: '',
      deliveryDate: lastDate,
      timeSlot: 'anytime',
      customTime: '',
      itemQtyById: {},
      freebieQtyById: {},
      note: '',
    };
    onStopsChange([...stops, newStop]);
  };

  const handleRemoveStop = (stopId: string, idx: number) => {
    if (stops.length <= 2) return;
    const next = stops.filter((st) => st.id !== stopId);
    onStopsChange(next);
    if (lumpSumStopNumber > next.length) {
      onLumpSumStopNumberChange(1);
    } else if (lumpSumStopNumber === idx + 1) {
      onLumpSumStopNumberChange(1);
    }
  };

  const handleDistributeEvenly = () => {
    if (stops.length === 0) return;
    const count = stops.length;
    const nextStops = stops.map((st) => ({
      ...st,
      itemQtyById: { ...st.itemQtyById },
      freebieQtyById: { ...st.freebieQtyById },
    }));

    for (const item of validItems) {
      const total = Math.max(0, Math.floor(Number(item.quantity) || 0));
      const base = Math.floor(total / count);
      const rem = total % count;
      nextStops.forEach((st, idx) => {
        st.itemQtyById[item.id] = base + (idx < rem ? 1 : 0);
      });
    }
    for (const fb of validFreebies) {
      const total = Math.max(0, Math.floor(Number(fb.quantity) || 0));
      const base = Math.floor(total / count);
      const rem = total % count;
      nextStops.forEach((st, idx) => {
        st.freebieQtyById[fb.id] = base + (idx < rem ? 1 : 0);
      });
    }
    onStopsChange(nextStops);
  };

  const handleFillRemainingToStop = (stopId: string) => {
    onStopsChange(
      stops.map((st) => {
        if (st.id !== stopId) return st;
        const nextItems = { ...st.itemQtyById };
        for (const item of validItems) {
          const allocatedElsewhere = stops
            .filter((other) => other.id !== stopId)
            .reduce((s, o) => s + Math.max(0, Math.floor(Number(o.itemQtyById[item.id]) || 0)), 0);
          nextItems[item.id] = Math.max(0, Math.floor(item.quantity || 0) - allocatedElsewhere);
        }
        const nextFreebies = { ...st.freebieQtyById };
        for (const fb of validFreebies) {
          const allocatedElsewhere = stops
            .filter((other) => other.id !== stopId)
            .reduce((s, o) => s + Math.max(0, Math.floor(Number(o.freebieQtyById[fb.id]) || 0)), 0);
          nextFreebies[fb.id] = Math.max(0, Math.floor(fb.quantity || 0) - allocatedElsewhere);
        }
        return { ...st, itemQtyById: nextItems, freebieQtyById: nextFreebies };
      })
    );
  };

  const handleCopyPrimaryToStop = (stopId: string) => {
    handleUpdateStop(stopId, {
      recipientName: primaryCustomer.name || '',
      recipientPhone: primaryCustomer.phone || '',
      address: primaryCustomer.address || '',
      latitude: primaryCustomer.latitude,
      longitude: primaryCustomer.longitude,
      mapsUrl: primaryCustomer.mapsUrl || '',
    });
  };

  const handlePickCustomerForStop = (stopId: string, c: Customer) => {
    handleUpdateStop(stopId, {
      recipientName: c.name || '',
      recipientPhone: c.phone || '',
      address: c.address || '',
      latitude: c.latitude,
      longitude: c.longitude,
      mapsUrl: c.mapsUrl || '',
    });
    setCustomerPickerStopId(null);
    setCustomerSearchText('');
  };

  return (
    <div className="space-y-4">
      {/* Delivery Mode Segmented Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/90">
        <div>
          <p className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
            <Split className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>รูปแบบจุดจัดส่ง</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            เลือก &ldquo;ส่งหลายจุด&rdquo; เมื่อ 1 ออเดอร์ต้องแยกส่งมากกว่า 1 สาขา/ที่อยู่ หรือนัดส่งคนละวัน
          </p>
        </div>

        <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 shadow-2xs shrink-0 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => handleToggleMode('single')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              deliveryMode === 'single'
                ? 'bg-[#0F172A] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            ส่งจุดเดียว (ปกติ)
          </button>
          <button
            type="button"
            onClick={() => handleToggleMode('multi_drop')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              deliveryMode === 'multi_drop'
                ? 'bg-[#2563EB] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>ส่งหลายจุด ({stops.length >= 2 ? stops.length : 2}+ จุด)</span>
          </button>
        </div>
      </div>

      {deliveryMode === 'multi_drop' && (
        <div className="space-y-4 animate-in fade-in duration-150">
          {/* Payment Collection Mode Card */}
          <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-indigo-600" />
                <span>รูปแบบการเก็บเงินสำหรับออเดอร์ส่งหลายจุด</span>
              </span>
              <span className="text-[11px] font-semibold text-indigo-700 bg-white px-2.5 py-0.5 rounded-full border border-indigo-200">
                วิธีชำระหลัก: {paymentMethod === 'cash' ? 'เก็บเงินสดหน้างาน' : 'โอนเงินเข้าบัญชี'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onPaymentCollectionModeChange('split')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  paymentCollectionMode === 'split'
                    ? 'bg-white border-indigo-600 ring-2 ring-indigo-500/15 shadow-xs'
                    : 'bg-white/70 border-slate-200 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                    <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                    แยกเก็บเงินแต่ละจุด
                  </span>
                  {paymentCollectionMode === 'split' && (
                    <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  ระบบคำนวณยอดเก็บของแต่ละจุดตามสินค้าที่ลงจริง (พร้อมเฉลี่ยส่วนลดให้อัตโนมัติ)
                </p>
              </button>

              <button
                type="button"
                onClick={() => onPaymentCollectionModeChange('lump_sum')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  paymentCollectionMode === 'lump_sum'
                    ? 'bg-white border-indigo-600 ring-2 ring-indigo-500/15 shadow-xs'
                    : 'bg-white/70 border-slate-200 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0F172A] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                    เก็บเงินรวมจุดเดียวทั้งบิล
                  </span>
                  {paymentCollectionMode === 'lump_sum' && (
                    <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                  เลือก 1 จุดเป็นผู้จ่ายรวมทั้งบิล ส่วนจุดอื่นคนขับไม่ต้องเก็บเงิน (แสดง ฿0 หน้างาน)
                </p>
              </button>
            </div>

            {paymentCollectionMode === 'lump_sum' && (
              <div className="pt-2 border-t border-indigo-200/70 flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-indigo-950">จุดที่เก็บเงินรวมทั้งบิล:</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {stops.map((st, idx) => {
                    const stopNo = idx + 1;
                    const active = lumpSumStopNumber === stopNo;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onLumpSumStopNumberChange(stopNo)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                        }`}
                      >
                        จุดที่ {stopNo}
                        {st.recipientName ? ` (${st.recipientName.slice(0, 14)})` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Allocation Status & Bulk Toolbar */}
          <div
            className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
              allocationSummary.isComplete
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start sm:items-center gap-2">
              {allocationSummary.isComplete ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
              )}
              <div className="text-xs">
                <span className="font-bold">
                  {validItems.length === 0
                    ? 'กรุณาเพิ่มรายการสินค้าด้านบนก่อนจัดสรรไปยังแต่ละจุด'
                    : allocationSummary.isComplete
                      ? `จัดสรรสินค้าครบถ้วนแล้ว (${allocationSummary.totalAllocated.toLocaleString()} / ${allocationSummary.totalExpected.toLocaleString()} หน่วย)`
                      : `จัดสรรไปแล้ว ${allocationSummary.totalAllocated.toLocaleString()} / ${allocationSummary.totalExpected.toLocaleString()} หน่วย — กรุณาจัดสรรให้ครบทุกสินค้า`}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {validItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleDistributeEvenly}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-300 hover:text-blue-700 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  แบ่งเท่าๆ กันทุกจุด
                </button>
              )}
              <button
                type="button"
                onClick={handleAddStop}
                className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>เพิ่มจุดส่ง</span>
              </button>
            </div>
          </div>

          {/* Per-Stop Cards */}
          <div className="space-y-3.5">
            {stops.map((stop, idx) => {
              const stopNo = idx + 1;
              const colInfo = stopCollections[idx] || { collectAmount: 0, isPaymentCollector: true };
              const stopTotalUnits =
                validItems.reduce((s, it) => s + Math.max(0, Math.floor(Number(stop.itemQtyById[it.id]) || 0)), 0) +
                validFreebies.reduce((s, fb) => s + Math.max(0, Math.floor(Number(stop.freebieQtyById[fb.id]) || 0)), 0);
              const detectedZip = extractThaiPostalCodeFromText(stop.address);
              const isPickerOpen = customerPickerStopId === stop.id;

              return (
                <div
                  key={stop.id}
                  className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
                >
                  {/* Stop Header */}
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[#0F172A] text-white text-xs font-bold">
                        <MapPin className="w-3 h-3 text-blue-300" />
                        จุดส่งที่ {stopNo}
                      </span>
                      <span className="text-xs font-semibold text-slate-600 tabular-nums">
                        รวม {stopTotalUnits.toLocaleString()} หน่วย
                      </span>
                      {paymentCollectionMode === 'split' ? (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                          {paymentMethod === 'cash' ? 'เก็บเงินสด' : 'ยอดชำระจุดนี้'} ฿
                          {colInfo.collectAmount.toLocaleString()}
                        </span>
                      ) : colInfo.isPaymentCollector ? (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 tabular-nums">
                          เก็บรวมทั้งบิลที่จุดนี้ ฿{colInfo.collectAmount.toLocaleString()}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                          เก็บเงินรวมที่จุด {lumpSumStopNumber} แล้ว (฿0 หน้างาน)
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCopyPrimaryToStop(stop.id)}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-blue-700 hover:bg-blue-50 border border-slate-200 bg-white flex items-center gap-1 cursor-pointer transition-colors"
                        title="คัดลอกชื่อ เบอร์ และที่อยู่จากลูกค้าหลัก"
                      >
                        <Copy className="w-3 h-3" />
                        <span>ใช้ลูกค้าหลัก</span>
                      </button>
                      {customers.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomerPickerStopId(isPickerOpen ? null : stop.id);
                            setCustomerSearchText('');
                          }}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition-colors ${
                            isPickerOpen
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'text-blue-700 bg-blue-50/70 border-blue-200 hover:bg-blue-100/70'
                          }`}
                        >
                          <Search className="w-3 h-3" />
                          <span>เลือกสาขา/ลูกค้า</span>
                        </button>
                      )}
                      {stops.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveStop(stop.id, idx)}
                          className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                          title={`ลบจุดส่งที่ ${stopNo}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Optional Customer Picker Drawer */}
                  {isPickerOpen && (
                    <div className="px-4 py-3 bg-blue-50/50 border-b border-blue-100 space-y-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={customerSearchText}
                          onChange={(e) => setCustomerSearchText(e.target.value)}
                          placeholder="ค้นหาชื่อร้าน/สาขา เบอร์โทร หรือที่อยู่..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                          autoFocus
                        />
                      </div>
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 bg-white rounded-lg border border-slate-200">
                        {filteredCustomers.length === 0 ? (
                          <div className="p-3 text-center text-xs text-slate-400">ไม่พบรายชื่อลูกค้าที่ค้นหา</div>
                        ) : (
                          filteredCustomers.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => handlePickCustomerForStop(stop.id, c)}
                              className="w-full px-3 py-2 text-left hover:bg-blue-50 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-slate-800 truncate">{c.name}</span>
                                {c.phone && (
                                  <span className="text-[11px] font-mono text-slate-500 shrink-0">{c.phone}</span>
                                )}
                              </div>
                              {c.address && (
                                <p className="text-[11px] text-slate-500 truncate mt-0.5">{c.address}</p>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {/* Stop Body */}
                  <div className="p-4 space-y-3.5">
                    {/* Row 1: Delivery Date + Time Slot (per stop!) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50/70 border border-slate-200/70">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-[#2563EB]" />
                          <span>วันนัดจัดส่งของจุดที่ {stopNo}</span>
                          <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="date"
                          value={stop.deliveryDate}
                          onChange={(e) => handleUpdateStop(stop.id, { deliveryDate: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] tabular-nums"
                        />
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          {[
                            { label: 'วันนี้', val: getTodayThailandDateIso() },
                            { label: 'พรุ่งนี้', val: getOffsetThailandDateIso(1) },
                            { label: '+2 วัน', val: getOffsetThailandDateIso(2) },
                            { label: '+3 วัน', val: getOffsetThailandDateIso(3) },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => handleUpdateStop(stop.id, { deliveryDate: preset.val })}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                                stop.deliveryDate === preset.val
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-blue-50'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-500" />
                          <span>ช่วงเวลาจัดส่งจุดที่ {stopNo}</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <select
                            value={stop.timeSlot}
                            onChange={(e) =>
                              handleUpdateStop(stop.id, {
                                timeSlot: e.target.value as StopTimeSlot,
                              })
                            }
                            className="flex-1 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                          >
                            <option value="anytime">ตามรอบปกติ</option>
                            <option value="morning">ช่วงเช้า (08:30 - 12:00)</option>
                            <option value="afternoon">ช่วงบ่าย (13:00 - 17:00)</option>
                            <option value="custom">ระบุเวลาเฉพาะ</option>
                          </select>
                          {stop.timeSlot === 'custom' && (
                            <input
                              type="time"
                              value={stop.customTime}
                              onChange={(e) => handleUpdateStop(stop.id, { customTime: e.target.value })}
                              className="w-28 px-2.5 py-2 text-xs font-medium bg-white border border-blue-300 rounded-lg tabular-nums"
                            />
                          )}
                        </div>
                        <p className="text-[10px] text-slate-500 mt-1.5 flex items-center gap-1">
                          <CalendarDays className="w-3 h-3 text-slate-400" />
                          <span>จุดนี้จะเข้าแผนจัดส่งของวันที่ {stop.deliveryDate || '-'} โดยอัตโนมัติ</span>
                        </p>
                      </div>
                    </div>

                    {/* Row 2: Recipient & Phone */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1">
                          <User className="w-3 h-3 text-slate-400" />
                          <span>ชื่อผู้รับ / สาขา (จุดที่ {stopNo})</span>
                        </label>
                        <input
                          type="text"
                          value={stop.recipientName}
                          onChange={(e) => handleUpdateStop(stop.id, { recipientName: e.target.value })}
                          placeholder="เช่น สาขาลาดพร้าว / คุณสมชาย"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          <span>เบอร์โทรหน้างานจุดที่ {stopNo}</span>
                        </label>
                        <input
                          type="tel"
                          value={stop.recipientPhone}
                          onChange={(e) => handleUpdateStop(stop.id, { recipientPhone: e.target.value })}
                          placeholder="เช่น 081-234-5678"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A] tabular-nums"
                        />
                      </div>
                    </div>

                    {/* Row 3: Address & Google Maps URL */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <div className="flex items-center justify-between mb-1 gap-2">
                          <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-rose-500" />
                            <span>
                              ที่อยู่จัดส่งจุดที่ {stopNo} <span className="text-rose-500">*</span>
                            </span>
                          </label>
                          {detectedZip ? (
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-md tabular-nums">
                              รหัสปณ. {detectedZip}
                            </span>
                          ) : requirePostalCode ? (
                            <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md">
                              กรุณาใส่รหัสไปรษณีย์ 5 หลัก
                            </span>
                          ) : null}
                        </div>
                        <textarea
                          rows={2}
                          value={stop.address}
                          onChange={(e) => handleUpdateStop(stop.id, { address: e.target.value })}
                          placeholder="บ้านเลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์ 5 หลัก"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1">
                          <Navigation className="w-3 h-3 text-blue-500" />
                          <span>ลิงก์แผนที่ / พิกัด GPS</span>
                        </label>
                        <input
                          type="text"
                          value={stop.mapsUrl || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            const coords = extractCoordsFromMapsUrl(val);
                            handleUpdateStop(stop.id, {
                              mapsUrl: val,
                              ...(coords.lat !== undefined && coords.lng !== undefined
                                ? { latitude: coords.lat, longitude: coords.lng }
                                : {}),
                            });
                          }}
                          placeholder="วางลิงก์ Google Maps หรือ 13.75,100.50"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                        />
                        {typeof stop.latitude === 'number' && typeof stop.longitude === 'number' && (
                          <p className="text-[10px] text-emerald-700 mt-1 font-mono tabular-nums">
                            พิกัด: {stop.latitude.toFixed(5)}, {stop.longitude.toFixed(5)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Row 4: Item & Freebie Quantity Allocator */}
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-[#2563EB]" />
                          <span>จำนวนสินค้าที่ลงจุดที่ {stopNo}</span>
                        </span>
                        {validItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleFillRemainingToStop(stop.id)}
                            className="text-[11px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline cursor-pointer"
                          >
                            ใส่ยอดที่เหลือทั้งหมดลงจุดนี้
                          </button>
                        )}
                      </div>

                      {validItems.length === 0 && validFreebies.length === 0 ? (
                        <div className="p-3 text-center text-xs text-slate-400">
                          ยังไม่มีรายการสินค้าในออเดอร์ กรุณาเพิ่มสินค้าในหัวข้อที่ 4 ด้านบนก่อน
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {validItems.map((item) => {
                            const qty = Math.max(0, Math.floor(Number(stop.itemQtyById[item.id]) || 0));
                            const totalAllocated = itemAllocatedMap[item.id] || 0;
                            const remaining = Math.floor(item.quantity || 0) - totalAllocated;
                            return (
                              <div
                                key={item.id}
                                className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap bg-white"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-slate-800 truncate">{item.name}</p>
                                  <div className="flex items-center gap-2 text-[10px] mt-0.5 tabular-nums">
                                    <span className="text-slate-500">
                                      สั่งรวม {item.quantity} {item.unit || 'แพค'}
                                    </span>
                                    <span
                                      className={
                                        remaining === 0
                                          ? 'text-emerald-600 font-semibold'
                                          : remaining > 0
                                            ? 'text-amber-600 font-bold'
                                            : 'text-rose-600 font-bold'
                                      }
                                    >
                                      {remaining === 0
                                        ? 'จัดสรรครบแล้ว'
                                        : remaining > 0
                                          ? `เหลือยังไม่แบ่ง ${remaining}`
                                          : `แบ่งเกิน ${Math.abs(remaining)}`}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateStopItemQty(stop.id, item.id, qty - 1)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    value={qty}
                                    onChange={(e) =>
                                      handleUpdateStopItemQty(stop.id, item.id, Number(e.target.value))
                                    }
                                    className="w-16 text-center py-1 text-xs font-bold text-[#0F172A] border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateStopItemQty(stop.id, item.id, qty + 1)}
                                    className="w-7 h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                  <span className="text-[11px] text-slate-500 w-9 truncate">
                                    {item.unit || 'แพค'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}

                          {validFreebies.map((fb) => {
                            const qty = Math.max(0, Math.floor(Number(stop.freebieQtyById[fb.id]) || 0));
                            const totalAllocated = freebieAllocatedMap[fb.id] || 0;
                            const remaining = Math.floor(fb.quantity || 0) - totalAllocated;
                            return (
                              <div
                                key={fb.id}
                                className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap bg-emerald-50/30"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold text-emerald-800 truncate flex items-center gap-1">
                                    <Gift className="w-3 h-3 shrink-0" />
                                    <span>[ของแถม] {fb.name}</span>
                                  </p>
                                  <div className="flex items-center gap-2 text-[10px] mt-0.5 tabular-nums">
                                    <span className="text-slate-500">
                                      แถมรวม {fb.quantity} {fb.unit || 'แพค'}
                                    </span>
                                    <span
                                      className={
                                        remaining === 0
                                          ? 'text-emerald-600 font-semibold'
                                          : remaining > 0
                                            ? 'text-amber-600 font-bold'
                                            : 'text-rose-600 font-bold'
                                      }
                                    >
                                      {remaining === 0
                                        ? 'จัดสรรครบแล้ว'
                                        : remaining > 0
                                          ? `เหลือยังไม่แบ่ง ${remaining}`
                                          : `แบ่งเกิน ${Math.abs(remaining)}`}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateStopFreebieQty(stop.id, fb.id, qty - 1)}
                                    className="w-7 h-7 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 flex items-center justify-center text-emerald-700 cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    value={qty}
                                    onChange={(e) =>
                                      handleUpdateStopFreebieQty(stop.id, fb.id, Number(e.target.value))
                                    }
                                    className="w-16 text-center py-1 text-xs font-bold text-emerald-900 bg-white border border-emerald-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateStopFreebieQty(stop.id, fb.id, qty + 1)}
                                    className="w-7 h-7 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 flex items-center justify-center text-emerald-700 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                  <span className="text-[11px] text-emerald-700 w-9 truncate">
                                    {fb.unit || 'แพค'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Row 5: Per-stop Note */}
                    <div>
                      <input
                        type="text"
                        value={stop.note}
                        onChange={(e) => handleUpdateStop(stop.id, { note: e.target.value })}
                        placeholder={`หมายเหตุเฉพาะจุดที่ ${stopNo} (ถ้ามี เช่น เข้าประตูหลัง, โทรแจ้งก่อนถึง 30 นาที)`}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] text-[#0F172A]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
