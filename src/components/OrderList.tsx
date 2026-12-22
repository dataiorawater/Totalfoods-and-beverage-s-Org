import React, { useState, useMemo, useEffect, useCallback, useRef, useDeferredValue } from 'react';
import {
  OnlineDeliveryPodRecord,
  Order,
  OrderStatus,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  formatThaiDateShort,
  getOffsetThailandDateIso,
  getThailandDateIso,
  getTodayThailandDateIso,
} from '../utils/dateUtils';
import {
  getDataScope,
  getUserSalesDivisionsLabel,
  hasPermission,
  isOrderInUserSalesScope,
  matchesStaffRecordIdentity,
  userHasSalesDivision,
} from '../services/permissions';
import {
  SalesOrderReceivable,
  SalesPaymentMethod,
  applyReceivableRealtimeDelta,
  extractParentOrderNumber,
  fetchAllReceivables,
  loadLocalReceivablesCache,
  normalizeReceivableOrderKey,
  recordDriverPodPaymentOutcome,
  recordReceivableSettlement,
  saveLocalReceivablesCache,
  subscribeReceivablesDeltaRealtime,
} from '../services/salesReceivablesService';
import { loadLocalOnlineDeliveryPods } from '../services/googleSheets';
import { resolvePaymentProofPhotoUrl } from '../services/googleDrive';
import { compressImageFile } from '../utils/geoUtils';
import { logAuditEvent } from '../services/auditLogger';
import {
  AlertCircle,
  Search,
  CheckCircle2,
  Clock,
  Truck,
  XCircle,
  Calendar,
  User,
  Users,
  Package,
  MapPin,
  Banknote,
  Plus,
  X,
  Store,
  ChevronRight,
  Receipt,
  ListOrdered,
  Camera,
  Landmark,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface OrderListProps {
  orders: Order[];
  currentUser: StaffUser;
  onSelectOrder: (order: Order) => void;
  onUpdateStatus: (orderId: string, newStatus: OrderStatus) => void;
  onOpenNewOrder: () => void;
  onOpenBillingQueue?: () => void;
  pendingBillCount?: number;
  roleList?: RoleDefinition[];
  sheetsConfig?: SheetsConfig;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}


interface DeliveredOrderPaymentSummary {
  bucket: 'unpaid' | 'paid';
  subStatus: 'unpaid' | 'partial' | 'paid';
  expectedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  unpaidReason: string;
  lastPaymentMethod: '' | 'cash' | 'transfer';
  openReceivables: SalesOrderReceivable[];
}

const roundCurrency = (val: number): number =>
  Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;

const formatBaht = (amount: number): string =>
  `฿${Number(amount || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const OrderList: React.FC<OrderListProps> = React.memo(({
  orders,
  currentUser,
  onSelectOrder,
  onOpenNewOrder,
  onOpenBillingQueue,
  pendingBillCount,
  roleList,
  sheetsConfig,
  onShowToast,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [salespersonFilter, setSalespersonFilter] = useState<string>('all');
  const [ownerViewMode, setOwnerViewMode] = useState<'team' | 'mine'>('mine');
  const [visibleCount, setVisibleCount] = useState<number>(25);
  const [receivables, setReceivables] = useState<SalesOrderReceivable[]>(() =>
    loadLocalReceivablesCache()
  );
  const [localPods] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );

  // Direct settlement modal state (for unpaid delivered order cards)
  const [settleOrder, setSettleOrder] = useState<Order | null>(null);
  const [settleSummary, setSettleSummary] = useState<DeliveredOrderPaymentSummary | null>(null);
  const [settleMultiMode, setSettleMultiMode] = useState<'single' | 'all'>('single');
  const [settleSelectedOrderKey, setSettleSelectedOrderKey] = useState<string>('');
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleMethod, setSettleMethod] = useState<SalesPaymentMethod>('transfer');
  const [settlePhotoDataUrl, setSettlePhotoDataUrl] = useState<string>('');
  const [settleNote, setSettleNote] = useState<string>('');
  const [settleErrorMsg, setSettleErrorMsg] = useState<string>('');
  const [isSubmittingSettle, setIsSubmittingSettle] = useState<boolean>(false);
  const [settleLightboxUrl, setSettleLightboxUrl] = useState<string | null>(null);
  const settleCameraRef = useRef<HTMLInputElement>(null);
  const settleGalleryRef = useRef<HTMLInputElement>(null);

  // Load (with 60s TTL cache) & subscribe to row-level Realtime deltas for payment receivables
  const loadReceivables = useCallback(async (bypassCache = false) => {
    try {
      const res = await fetchAllReceivables({ bypassCache });
      if (!res.schemaMissing && Array.isArray(res.items)) {
        setReceivables(res.items);
      }
    } catch {
      // keep cached receivables on transient network errors
    }
  }, []);

  useEffect(() => {
    void loadReceivables(false);
    const unsub = subscribeReceivablesDeltaRealtime((type, record, deletedOrderKey) => {
      setReceivables((prev) => {
        const next = applyReceivableRealtimeDelta(prev, type, record, deletedOrderKey);
        if (next !== prev) {
          saveLocalReceivablesCache(next);
        }
        return next;
      });
    });
    return unsub;
  }, [loadReceivables]);

  // Lock default order list view to logged-in user's own orders when switching user/role
  useEffect(() => {
    setOwnerViewMode('mine');
    setSalespersonFilter('all');
  }, [currentUser.id, currentUser.name]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(25);
  }, [searchTerm, statusFilter, dateFilter, salespersonFilter, ownerViewMode]);

  // 1. Scope orders strictly according to user's sales data scope ('own' | 'team' | 'all')
  const salesScope = getDataScope(currentUser, 'sales');
  const isOwnScope = salesScope === 'own';
  const isTeamScope = salesScope === 'team';
  const isSalesMotocycleRole =
    userHasSalesDivision(currentUser, 'motorcycle') &&
    !userHasSalesDivision(currentUser, 'preorder');
  const divisionLabel = getUserSalesDivisionsLabel(currentUser);

  const scopeAuthorizedOrders = useMemo(() => {
    if (salesScope === 'all') return orders;
    return orders.filter((ord) => isOrderInUserSalesScope(currentUser, ord));
  }, [orders, currentUser, salesScope]);

  const myOwnOrders = useMemo(() => {
    return scopeAuthorizedOrders.filter((ord) =>
      matchesStaffRecordIdentity(currentUser, {
        id: ord.salespersonId,
        name: ord.salespersonName,
        email: ord.salespersonEmail,
      })
    );
  }, [scopeAuthorizedOrders, currentUser]);

  const baseOrders = useMemo(() => {
    if (isOwnScope || ownerViewMode === 'mine') {
      return myOwnOrders;
    }
    return scopeAuthorizedOrders;
  }, [isOwnScope, ownerViewMode, myOwnOrders, scopeAuthorizedOrders]);

  // Orders scoped to the currently active salesperson selection (used for consistent tab counts)
  const salespersonScopedOrders = useMemo(() => {
    if (!isOwnScope && ownerViewMode !== 'mine' && salespersonFilter !== 'all') {
      return baseOrders.filter((ord) => {
        const ordKey = String(ord.salespersonId || ord.salespersonName || '').trim();
        return ordKey === salespersonFilter || ord.salespersonName === salespersonFilter;
      });
    }
    return baseOrders;
  }, [baseOrders, isOwnScope, ownerViewMode, salespersonFilter]);

  // Index active receivables and POD payment outcomes by orderNumber & parentOrderNumber
  const orderPaymentSummaryMap = useMemo(() => {
    const recByKey = new Map<string, SalesOrderReceivable[]>();
    for (const rec of receivables) {
      if (rec.paymentStatus === 'voided') continue;
      const keys = new Set<string>();
      const k1 = normalizeReceivableOrderKey(rec.orderKey);
      const k2 = normalizeReceivableOrderKey(rec.parentOrderNumber);
      if (k1) keys.add(k1);
      if (k2) keys.add(k2);
      keys.forEach((k) => {
        const list = recByKey.get(k);
        if (list) {
          if (!list.some((existing) => existing.orderKey === rec.orderKey)) {
            list.push(rec);
          }
        } else {
          recByKey.set(k, [rec]);
        }
      });
    }

    const podByKey = new Map<string, OnlineDeliveryPodRecord[]>();
    for (const pod of localPods) {
      if (pod.status !== 'completed') continue;
      if (pod.paymentCollectionStatus !== 'collected' && pod.paymentCollectionStatus !== 'unpaid') {
        continue;
      }
      const keys = new Set<string>();
      const k1 = normalizeReceivableOrderKey(pod.orderNumber);
      const k2 = normalizeReceivableOrderKey(extractParentOrderNumber(pod.orderNumber));
      if (k1) keys.add(k1);
      if (k2) keys.add(k2);
      keys.forEach((k) => {
        const list = podByKey.get(k);
        if (list) list.push(pod);
        else podByKey.set(k, [pod]);
      });
    }

    const map = new Map<string, DeliveredOrderPaymentSummary>();

    for (const ord of scopeAuthorizedOrders) {
      if (ord.status === 'cancelled') continue;

      const lookupKeys = [
        normalizeReceivableOrderKey(ord.orderNumber),
        normalizeReceivableOrderKey(ord.id),
      ].filter(Boolean);

      const matchedRecMap = new Map<string, SalesOrderReceivable>();
      for (const k of lookupKeys) {
        const list = recByKey.get(k);
        if (list) {
          for (const rec of list) {
            matchedRecMap.set(rec.orderKey, rec);
          }
        }
      }
      const matchedRecs = Array.from(matchedRecMap.values());

      // Require that the order has actually been delivered (completed or has a recorded delivery receivable)
      const isDelivered = ord.status === 'completed' || matchedRecs.length > 0;
      if (!isDelivered) continue;

      if (matchedRecs.length > 0) {
        const expectedAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.expectedAmount || 0), 0)
        );
        const paidAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.paidAmount || 0), 0)
        );
        const remainingAmount = roundCurrency(
          matchedRecs.reduce((sum, r) => sum + Number(r.remainingAmount || 0), 0)
        );
        const hasUnpaid =
          matchedRecs.some((r) => r.paymentStatus === 'unpaid' || r.paymentStatus === 'partial') ||
          remainingAmount > 0.005;

        const unpaidReason =
          matchedRecs.map((r) => String(r.unpaidReason || '').trim()).find(Boolean) || '';
        const lastPaymentMethod =
          matchedRecs.map((r) => r.lastPaymentMethod).find((m) => m === 'cash' || m === 'transfer') ||
          '';

        const openReceivables = matchedRecs
          .filter(
            (r) =>
              r.paymentStatus === 'unpaid' ||
              r.paymentStatus === 'partial' ||
              Number(r.remainingAmount || 0) > 0.005
          )
          .sort((a, b) => a.orderKey.localeCompare(b.orderKey, 'th', { numeric: true }));

        map.set(ord.id, {
          bucket: hasUnpaid ? 'unpaid' : 'paid',
          subStatus: hasUnpaid ? (paidAmount > 0.005 ? 'partial' : 'unpaid') : 'paid',
          expectedAmount: expectedAmount > 0 ? expectedAmount : roundCurrency(ord.netAmount ?? 0),
          paidAmount,
          remainingAmount: hasUnpaid ? remainingAmount : 0,
          unpaidReason,
          lastPaymentMethod,
          openReceivables,
        });
        continue;
      }

      // Secondary fallback from completed POD records (when receivable table isn't synced yet)
      const matchedPods: OnlineDeliveryPodRecord[] = [];
      for (const k of lookupKeys) {
        const list = podByKey.get(k);
        if (list) matchedPods.push(...list);
      }

      if (matchedPods.length > 0) {
        const unpaidPod = matchedPods.find((p) => p.paymentCollectionStatus === 'unpaid');
        const netAmt = roundCurrency(ord.netAmount ?? 0);
        if (unpaidPod) {
          map.set(ord.id, {
            bucket: 'unpaid',
            subStatus: 'unpaid',
            expectedAmount: netAmt,
            paidAmount: 0,
            remainingAmount: netAmt,
            unpaidReason: String(unpaidPod.paymentUnpaidReason || '').trim(),
            lastPaymentMethod: '',
            openReceivables: [],
          });
        } else {
          const collectedPod = matchedPods.find((p) => p.paymentCollectionStatus === 'collected');
          map.set(ord.id, {
            bucket: 'paid',
            subStatus: 'paid',
            expectedAmount: netAmt,
            paidAmount: netAmt,
            remainingAmount: 0,
            unpaidReason: '',
            lastPaymentMethod:
              collectedPod?.paymentCollectedMethod === 'cash' ||
              collectedPod?.paymentCollectedMethod === 'transfer'
                ? collectedPod.paymentCollectedMethod
                : '',
            openReceivables: [],
          });
        }
      }
    }

    return map;
  }, [receivables, localPods, scopeAuthorizedOrders]);

  // Permission: salesperson can immediately settle their own unpaid delivered orders,
  // and users with `customer_receivables:collect` permission can settle any visible order.
  const canCollectReceivablesGlobal = useMemo(
    () => hasPermission(currentUser, 'customer_receivables:collect', roleList),
    [currentUser, roleList]
  );

  const canSettleOrder = useCallback(
    (order: Order): boolean => {
      if (canCollectReceivablesGlobal) return true;
      return matchesStaffRecordIdentity(currentUser, {
        id: order.salespersonId,
        name: order.salespersonName,
        email: order.salespersonEmail,
      });
    },
    [canCollectReceivablesGlobal, currentUser]
  );

  const closeSettleModal = useCallback(() => {
    if (isSubmittingSettle) return;
    setSettleOrder(null);
    setSettleSummary(null);
    setSettleSelectedOrderKey('');
    setSettleAmountInput('');
    setSettlePhotoDataUrl('');
    setSettleNote('');
    setSettleErrorMsg('');
  }, [isSubmittingSettle]);

  const openSettleModal = useCallback(
    (order: Order, summary: DeliveredOrderPaymentSummary) => {
      const openRecs = summary.openReceivables || [];
      setSettleOrder(order);
      setSettleSummary(summary);
      setSettleErrorMsg('');
      setSettlePhotoDataUrl('');
      setSettleNote('');

      if (openRecs.length > 0) {
        const first = openRecs[0];
        setSettleMultiMode('single');
        setSettleSelectedOrderKey(first.orderKey);
        setSettleAmountInput(first.remainingAmount > 0 ? String(first.remainingAmount) : '');
        setSettleMethod(first.lastPaymentMethod || summary.lastPaymentMethod || 'transfer');
      } else {
        setSettleMultiMode('single');
        setSettleSelectedOrderKey('');
        setSettleAmountInput(summary.remainingAmount > 0 ? String(summary.remainingAmount) : '');
        setSettleMethod(summary.lastPaymentMethod || 'transfer');
      }
    },
    []
  );

  const activeSettleOpenReceivables = useMemo(
    () => settleSummary?.openReceivables || [],
    [settleSummary]
  );

  const activeSingleReceivable = useMemo(() => {
    if (activeSettleOpenReceivables.length === 0) return null;
    return (
      activeSettleOpenReceivables.find((r) => r.orderKey === settleSelectedOrderKey) ||
      activeSettleOpenReceivables[0]
    );
  }, [activeSettleOpenReceivables, settleSelectedOrderKey]);

  const handleSelectSettleStop = useCallback((rec: SalesOrderReceivable) => {
    setSettleSelectedOrderKey(rec.orderKey);
    setSettleAmountInput(rec.remainingAmount > 0 ? String(rec.remainingAmount) : '');
    setSettleErrorMsg('');
  }, []);

  const handleSelectSettlePhoto = useCallback(
    async (file?: File | null) => {
      if (!file) return;
      try {
        const compressed = await compressImageFile(file, 1100, 1100, 0.8);
        setSettlePhotoDataUrl(compressed);
        setSettleErrorMsg('');
      } catch {
        const msg = 'กรุณาลองเลือกรูปใหม่อีกครั้ง';
        setSettleErrorMsg(`อ่านไฟล์รูปไม่สำเร็จ: ${msg}`);
        onShowToast?.('error', 'อ่านไฟล์รูปไม่สำเร็จ', msg);
      }
    },
    [onShowToast]
  );

  const handleSubmitSettlement = useCallback(async () => {
    if (!settleOrder || !settleSummary || isSubmittingSettle) return;
    if (!canSettleOrder(settleOrder)) {
      const msg = 'คุณสามารถกดรับชำระได้เฉพาะออเดอร์ของตนเองหรือผู้มีสิทธิ์รับชำระเท่านั้น';
      setSettleErrorMsg(msg);
      onShowToast?.('error', 'ไม่มีสิทธิ์รับชำระเงิน', msg);
      return;
    }

    const openRecs = settleSummary.openReceivables || [];
    const isBulkAll = openRecs.length > 1 && settleMultiMode === 'all';

    if (!settlePhotoDataUrl) {
      const msg = 'บังคับแนบรูปสลิปโอนหรือหลักฐานรับเงินสด 1 รูปทุกครั้งเพื่อการตรวจสอบบัญชี';
      setSettleErrorMsg(msg);
      onShowToast?.('error', 'กรุณาแนบรูปหลักฐานการรับเงิน 1 รูป', msg);
      return;
    }

    const parsedAmount = Number(String(settleAmountInput || '').replace(/,/g, ''));
    if (!isBulkAll && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
      const msg = 'จำนวนเงินที่รับชำระต้องมากกว่า 0 บาท';
      setSettleErrorMsg(msg);
      onShowToast?.('error', 'กรุณาระบุยอดเงินที่รับชำระ', msg);
      return;
    }

    setSettleErrorMsg('');
    setIsSubmittingSettle(true);
    try {
      const todayIso = getTodayThailandDateIso();
      const methodLabel = settleMethod === 'transfer' ? 'โอนเงิน' : 'เงินสด';

      if (isBulkAll) {
        const totalBulkAmount = roundCurrency(
          openRecs.reduce((sum, r) => sum + Number(r.remainingAmount || 0), 0)
        );
        const uploadedPhotoUrl = await resolvePaymentProofPhotoUrl(settlePhotoDataUrl, {
          orderNumber: settleOrder.orderNumber,
          dateIso: todayIso,
          paymentMethod: settleMethod,
          stage: 'settlement',
          collectorName: currentUser.name,
          customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
        });

        let successCount = 0;
        let settledTotal = 0;
        const failedKeys: string[] = [];

        for (const rec of openRecs) {
          const recAmount = roundCurrency(rec.remainingAmount);
          if (recAmount <= 0) continue;
          const res = await recordReceivableSettlement({
            receivable: rec,
            amount: recAmount,
            paymentMethod: settleMethod,
            proofPhotoUrl: uploadedPhotoUrl,
            collectedById: currentUser.id,
            collectedByName: currentUser.name,
            collectedByRole: currentUser.role,
            note: settleNote.trim(),
          });
          if (res.success) {
            successCount += 1;
            settledTotal = roundCurrency(settledTotal + recAmount);
            logAuditEvent({
              module: 'sales',
              action: 'UPDATE',
              entityType: 'sales_receivable_settlement',
              entityId: rec.orderKey,
              entityLabel: `#${rec.orderKey} · ${rec.customerName}`,
              summary: `รับชำระยอดค้างแบบปิดทุกจุด #${rec.orderKey} (${methodLabel}) ${formatBaht(recAmount)}`,
              source: 'OrderList',
            });
          } else {
            failedKeys.push(`${rec.orderKey}${res.error ? ` (${res.error})` : ''}`);
          }
        }

        await loadReceivables(true);

        if (failedKeys.length > 0) {
          const errDetail = `บันทึกสำเร็จ ${successCount}/${openRecs.length} จุด · ไม่สำเร็จ: ${failedKeys.join(', ')}`;
          setSettleErrorMsg(errDetail);
          onShowToast?.('error', 'บันทึกรับชำระได้บางส่วน', errDetail);
          return;
        }

        onShowToast?.(
          'success',
          'ปิดยอดค้างทุกจุดเรียบร้อย',
          `#${settleOrder.orderNumber} (${successCount} จุด) · รับชำระรวม ${formatBaht(settledTotal || totalBulkAmount)} (${methodLabel})`
        );
        setSettleOrder(null);
        setSettleSummary(null);
        return;
      }

      // Single open receivable in Supabase
      if (activeSingleReceivable) {
        const uploadedPhotoUrl = await resolvePaymentProofPhotoUrl(settlePhotoDataUrl, {
          orderNumber: activeSingleReceivable.orderKey,
          dateIso: todayIso,
          paymentMethod: settleMethod,
          stage: 'settlement',
          collectorName: currentUser.name,
          customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
        });

        const res = await recordReceivableSettlement({
          receivable: activeSingleReceivable,
          amount: parsedAmount,
          paymentMethod: settleMethod,
          proofPhotoUrl: uploadedPhotoUrl,
          collectedById: currentUser.id,
          collectedByName: currentUser.name,
          collectedByRole: currentUser.role,
          note: settleNote.trim(),
        });

        if (!res.success) {
          setSettleErrorMsg(res.error || 'บันทึกรับชำระไม่สำเร็จ');
          onShowToast?.('error', 'บันทึกรับชำระไม่สำเร็จ', res.error || '');
          return;
        }

        logAuditEvent({
          module: 'sales',
          action: 'UPDATE',
          entityType: 'sales_receivable_settlement',
          entityId: activeSingleReceivable.orderKey,
          entityLabel: `#${activeSingleReceivable.orderKey} · ${activeSingleReceivable.customerName}`,
          summary: `รับชำระยอดค้าง #${activeSingleReceivable.orderKey} (${methodLabel}) ${formatBaht(parsedAmount)}`,
          source: 'OrderList',
        });

        onShowToast?.(
          'success',
          'บันทึกรับชำระเงินเรียบร้อย',
          `#${activeSingleReceivable.orderKey} · รับชำระ ${formatBaht(parsedAmount)} (${methodLabel})`
        );
        setSettleOrder(null);
        setSettleSummary(null);
        await loadReceivables(true);
        return;
      }

      // Fallback when unpaid delivered order came only from local POD (no receivable row yet)
      const orderKey = normalizeReceivableOrderKey(settleOrder.orderNumber || settleOrder.id);
      const parentOrderNumber = extractParentOrderNumber(settleOrder.orderNumber || settleOrder.id);
      const resolvedChannel =
        settleOrder.salesChannel === 'motorcycle' || settleOrder.salesChannel === 'preorder'
          ? settleOrder.salesChannel
          : userHasSalesDivision(currentUser, 'motorcycle') &&
              !userHasSalesDivision(currentUser, 'preorder')
            ? 'motorcycle'
            : 'preorder';

      const uploadedPhotoUrl = await resolvePaymentProofPhotoUrl(settlePhotoDataUrl, {
        orderNumber: orderKey,
        dateIso: todayIso,
        paymentMethod: settleMethod,
        stage: 'settlement',
        collectorName: currentUser.name,
        customFolderId: sheetsConfig?.paymentProofPhotoFolderId || undefined,
      });

      const podRes = await recordDriverPodPaymentOutcome({
        orderKey,
        parentOrderNumber,
        salesChannel: resolvedChannel,
        customerName: settleOrder.customerName,
        customerPhone: settleOrder.customerPhone || '',
        salespersonId: settleOrder.salespersonId || currentUser.id,
        salespersonName: settleOrder.salespersonName || currentUser.name,
        deliveryDate: settleOrder.deliveryDate || todayIso,
        driverId: currentUser.id,
        driverName: currentUser.name,
        driverRole: currentUser.role,
        expectedAmount: settleSummary.expectedAmount,
        collectionStatus: 'collected',
        collectedAmount: parsedAmount,
        paymentMethod: settleMethod,
        proofPhotoUrl: uploadedPhotoUrl,
        note: settleNote.trim(),
      });

      if (!podRes.success) {
        setSettleErrorMsg(podRes.error || 'บันทึกรับชำระไม่สำเร็จ');
        onShowToast?.('error', 'บันทึกรับชำระไม่สำเร็จ', podRes.error || '');
        return;
      }

      logAuditEvent({
        module: 'sales',
        action: 'UPDATE',
        entityType: 'sales_receivable_settlement',
        entityId: orderKey,
        entityLabel: `#${orderKey} · ${settleOrder.customerName}`,
        summary: `รับชำระยอดค้าง #${orderKey} (${methodLabel}) ${formatBaht(parsedAmount)}`,
        source: 'OrderList',
      });

      onShowToast?.(
        'success',
        'บันทึกรับชำระเงินเรียบร้อย',
        `#${orderKey} · รับชำระ ${formatBaht(parsedAmount)} (${methodLabel})`
      );
      setSettleOrder(null);
      setSettleSummary(null);
      await loadReceivables(true);
    } catch (err: any) {
      const msg = err?.message || 'กรุณาลองใหม่อีกครั้ง';
      setSettleErrorMsg(msg);
      onShowToast?.('error', 'บันทึกรับชำระไม่สำเร็จ', msg);
    } finally {
      setIsSubmittingSettle(false);
    }
  }, [
    settleOrder,
    settleSummary,
    isSubmittingSettle,
    canSettleOrder,
    settleMultiMode,
    settlePhotoDataUrl,
    settleAmountInput,
    settleMethod,
    settleNote,
    currentUser,
    sheetsConfig?.paymentProofPhotoFolderId,
    activeSingleReceivable,
    loadReceivables,
    onShowToast,
  ]);

  // Extract distinct salespersons strictly within authorized scope
  const distinctSalespersons = useMemo(() => {
    const map = new Map<string, string>();
    scopeAuthorizedOrders.forEach((o) => {
      const key = String(o.salespersonId || o.salespersonName || '').trim();
      const label = String(o.salespersonName || o.salespersonId || '').trim();
      if (key && label) {
        map.set(key, label);
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [scopeAuthorizedOrders]);

  // 2. Filter by search, status / payment tab, and date (precomputed date references + deferred search query)
  const filteredOrders = useMemo(() => {
    const todayIso = dateFilter !== 'all' ? getTodayThailandDateIso() : '';
    const yesterdayIso = dateFilter === 'yesterday' ? getOffsetThailandDateIso(-1) : '';
    const thisMonthPrefix = dateFilter === 'this_month' ? todayIso.slice(0, 7) : '';
    const q = deferredSearchTerm.toLowerCase().trim();

    return salespersonScopedOrders.filter((ord) => {
      // Status / Delivered payment filter
      if (statusFilter === 'payment_unpaid') {
        const summary = orderPaymentSummaryMap.get(ord.id);
        if (!summary || summary.bucket !== 'unpaid') return false;
      } else if (statusFilter === 'payment_paid') {
        const summary = orderPaymentSummaryMap.get(ord.id);
        if (!summary || summary.bucket !== 'paid') return false;
      } else if (statusFilter !== 'all' && ord.status !== statusFilter) {
        return false;
      }

      // Date filter (strict Thailand UTC+7 calendar date comparison)
      if (dateFilter !== 'all') {
        const ordIso = getThailandDateIso(ord.createdAt);
        if (!ordIso) return false;
        if (dateFilter === 'today') {
          if (ordIso !== todayIso) return false;
        } else if (dateFilter === 'yesterday') {
          if (ordIso !== yesterdayIso) return false;
        } else if (dateFilter === 'this_month') {
          if (!ordIso.startsWith(thisMonthPrefix)) return false;
        }
      }

      // Search query (order number, bill number, customer name, phone, items)
      if (q) {
        const matchNumber = String(ord.orderNumber || '').toLowerCase().includes(q);
        const matchBill = String(ord.billNumber || '').toLowerCase().includes(q);
        const matchCust = String(ord.customerName || '').toLowerCase().includes(q);
        const matchPhone = String(ord.customerPhone || '').includes(q);
        const matchSales = String(ord.salespersonName || '').toLowerCase().includes(q);
        const matchItem = (ord.items || []).some((it) => String(it.name || '').toLowerCase().includes(q));
        if (!matchNumber && !matchBill && !matchCust && !matchPhone && !matchSales && !matchItem) return false;
      }

      return true;
    });
  }, [salespersonScopedOrders, statusFilter, orderPaymentSummaryMap, dateFilter, deferredSearchTerm]);

  // Status Badge Component
  const getStatusBadge = (status: OrderStatus, size: 'sm' | 'base' = 'sm') => {
    const sizeClasses =
      size === 'base'
        ? 'px-3 py-1 text-xs sm:text-sm gap-1.5'
        : 'px-2.5 py-0.5 text-xs gap-1';

    switch (status) {
      case 'pending':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-amber-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <Clock className="w-3.5 h-3.5 text-amber-50 shrink-0" />
            <span>รอจัดส่ง</span>
          </span>
        );
      case 'confirmed':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-blue-600 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-blue-100 shrink-0" />
            <span>ยืนยันแล้ว</span>
          </span>
        );
      case 'delivering':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-blue-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <Truck className="w-3.5 h-3.5 text-blue-50 shrink-0 animate-pulse" />
            <span>กำลังจัดส่ง</span>
          </span>
        );
      case 'completed':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-emerald-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-50 shrink-0" />
            <span>ส่งมอบสำเร็จ</span>
          </span>
        );
      case 'cancelled':
        return (
          <span
            className={`inline-flex items-center font-bold rounded-full bg-rose-500 text-white shadow-sm shrink-0 whitespace-nowrap ${sizeClasses}`}
          >
            <XCircle className="w-3.5 h-3.5 text-rose-50 shrink-0" />
            <span>ยกเลิก</span>
          </span>
        );
    }
  };

  // Status & delivered payment counts computed in a single O(N) pass
  const {
    pendingCount,
    deliveringCount,
    completedCount,
    unpaidDeliveredCount,
    paidDeliveredCount,
    cancelledCount,
  } = useMemo(() => {
    let pending = 0;
    let delivering = 0;
    let completed = 0;
    let unpaid = 0;
    let paid = 0;
    let cancelled = 0;

    for (const o of salespersonScopedOrders) {
      if (o.status === 'pending') pending += 1;
      else if (o.status === 'delivering') delivering += 1;
      else if (o.status === 'completed') completed += 1;
      else if (o.status === 'cancelled') cancelled += 1;

      const bucket = orderPaymentSummaryMap.get(o.id)?.bucket;
      if (bucket === 'unpaid') unpaid += 1;
      else if (bucket === 'paid') paid += 1;
    }

    return {
      pendingCount: pending,
      deliveringCount: delivering,
      completedCount: completed,
      unpaidDeliveredCount: unpaid,
      paidDeliveredCount: paid,
      cancelledCount: cancelled,
    };
  }, [salespersonScopedOrders, orderPaymentSummaryMap]);

  // Financial summary for active unpaid/paid tab
  const paymentTabTotals = useMemo(() => {
    if (statusFilter !== 'payment_unpaid' && statusFilter !== 'payment_paid') {
      return null;
    }
    let totalRemaining = 0;
    let totalPaid = 0;
    let totalExpected = 0;
    for (const ord of filteredOrders) {
      const info = orderPaymentSummaryMap.get(ord.id);
      if (!info) continue;
      totalRemaining += info.remainingAmount;
      totalPaid += info.paidAmount;
      totalExpected += info.expectedAmount;
    }
    return {
      count: filteredOrders.length,
      totalRemaining: roundCurrency(totalRemaining),
      totalPaid: roundCurrency(totalPaid),
      totalExpected: roundCurrency(totalExpected),
    };
  }, [statusFilter, filteredOrders, orderPaymentSummaryMap]);

  const canCreateOrder = hasPermission(currentUser, 'orders:create');

  return (
    <div className="space-y-4 max-w-full overflow-hidden">
      {/* Page Header & New Order Button */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <ListOrdered className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
              รายการออเดอร์
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {isOwnScope || ownerViewMode === 'mine'
                ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการเฉพาะของคุณ (${currentUser.name})${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                : isTeamScope
                  ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการทั้งหมดในทีม${divisionLabel ? ` ${divisionLabel}` : ''}${isSalesMotocycleRole ? ' (Total_DB_Online)' : ''}`
                  : isSalesMotocycleRole
                    ? `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการ (ดึงข้อมูลจาก Total_DB_Online)`
                    : `แสดง ${filteredOrders.length.toLocaleString()} จาก ${baseOrders.length.toLocaleString()} รายการทั้งหมดในระบบ`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {onOpenBillingQueue && (
            <button
              id="btn-orders-pending-bills"
              type="button"
              onClick={onOpenBillingQueue}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-teal-50 text-[#0F766E] border border-teal-300 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer shrink-0 tabular-nums"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>ออเดอร์ที่ต้องเปิดบิล</span>
              {typeof pendingBillCount === 'number' && pendingBillCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-extrabold leading-none">
                  {pendingBillCount.toLocaleString()}
                </span>
              )}
            </button>
          )}

          {canCreateOrder && (
            <button
              id="btn-orders-top-new-order"
              type="button"
              onClick={onOpenNewOrder}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>ลงออเดอร์ใหม่</span>
            </button>
          )}
        </div>
      </div>

      {/* Top Filter & Search Controls */}
      <div className="bg-white p-2.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-2.5">
        {/* My Orders vs Team/All Orders Switcher */}
        {!isOwnScope && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="grid grid-cols-2 sm:inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1 w-full sm:w-auto max-w-full">
              <button
                type="button"
                onClick={() => setOwnerViewMode('team')}
                className={`min-w-0 flex-1 sm:flex-none inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                  ownerViewMode === 'team'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {isTeamScope
                    ? divisionLabel
                      ? `ทีม ${divisionLabel}`
                      : 'ออเดอร์ทั้งทีม'
                    : 'ออเดอร์ทั้งหมด'}
                </span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold tabular-nums shrink-0 ${
                    ownerViewMode === 'team'
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  {scopeAuthorizedOrders.length.toLocaleString()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOwnerViewMode('mine');
                  setSalespersonFilter('all');
                }}
                className={`min-w-0 flex-1 sm:flex-none inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                  ownerViewMode === 'mine'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <User className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">ของฉัน</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-extrabold tabular-nums shrink-0 ${
                    ownerViewMode === 'mine'
                      ? 'bg-blue-50 text-blue-700'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  {myOwnOrders.length.toLocaleString()}
                </span>
              </button>
            </div>
            {isTeamScope && (
              <span className="text-[11px] font-semibold text-slate-500">
                ขอบเขตข้อมูล: เฉพาะทีม{divisionLabel ? ` ${divisionLabel}` : 'ของคุณ'}
              </span>
            )}
          </div>
        )}

        {/* Search Bar & Dropdowns Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {/* Search Bar */}
          <div className="relative flex-1 min-w-0">
            <input
              id="search-orders-input"
              type="text"
              placeholder="ค้นหาชื่อลูกค้า, เบอร์โทร, เลขออเดอร์, หมายเลขบิล..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 sm:pl-9 pr-8 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors shadow-2xs placeholder:text-slate-400"
            />
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 absolute left-2.5 sm:left-3 top-2.5 sm:top-2.5 pointer-events-none" />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-2 sm:top-2 p-0.5 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer transition-colors"
                title="ล้างคำค้นหา"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Dropdowns (Date & Salesperson) */}
          <div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0 shrink-0">
            {/* Date Filter */}
            <div className="relative flex-1 min-w-0 sm:w-40">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="filter-date-select"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="w-full min-w-0 pl-8 pr-2.5 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-medium cursor-pointer focus:ring-2 focus:ring-blue-500 focus:bg-white shadow-2xs truncate"
              >
                <option value="all">ทุกช่วงเวลา</option>
                <option value="today">วันนี้</option>
                <option value="yesterday">เมื่อวาน</option>
                <option value="this_month">เดือนนี้</option>
              </select>
            </div>

            {/* Team / Company Salesperson Filter */}
            {!isOwnScope && ownerViewMode !== 'mine' && (
              <div className="relative flex-1 min-w-0 sm:w-48">
                <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="filter-sales-select"
                  value={salespersonFilter}
                  onChange={(e) => setSalespersonFilter(e.target.value)}
                  className="w-full min-w-0 pl-8 pr-2.5 py-1.5 sm:py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-medium cursor-pointer focus:ring-2 focus:ring-blue-500 focus:bg-white shadow-2xs truncate"
                >
                  <option value="all">
                    {isTeamScope
                      ? `ทุกคนในทีม (${scopeAuthorizedOrders.length})`
                      : `เซลล์ทุกคน (${scopeAuthorizedOrders.length})`}
                  </option>
                  {distinctSalespersons.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Status Filter: Compact, horizontally scrollable on mobile (no wrapping/truncation), flex on desktop */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar p-1 bg-slate-100/90 rounded-xl sm:bg-transparent sm:p-0 sm:gap-2 sm:flex-wrap text-xs">
          {/* All Orders */}
          <button
            id="status-filter-all"
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-white sm:bg-slate-100 text-slate-600 hover:bg-slate-200/80 border border-slate-200/80 sm:border-transparent'
            }`}
          >
            <span>ทั้งหมด</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'all'
                  ? 'bg-blue-700 text-blue-100'
                  : 'bg-slate-200 text-slate-700'
              }`}
            >
              {salespersonScopedOrders.length}
            </span>
          </button>

          {/* Pending */}
          <button
            id="status-filter-pending"
            type="button"
            onClick={() => setStatusFilter('pending')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'pending'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-white sm:bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200/90 sm:border-amber-200/60'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>รอจัดส่ง</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'pending'
                  ? 'bg-amber-700 text-amber-100'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {pendingCount}
            </span>
          </button>

          {/* Delivering */}
          <button
            id="status-filter-delivering"
            type="button"
            onClick={() => setStatusFilter('delivering')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'delivering'
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-white sm:bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200/90 sm:border-blue-200/60'
            }`}
          >
            <Truck className="w-3.5 h-3.5 shrink-0" />
            <span>กำลังจัดส่ง</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'delivering'
                  ? 'bg-blue-700 text-blue-100'
                  : 'bg-blue-100 text-blue-800'
              }`}
            >
              {deliveringCount}
            </span>
          </button>

          {/* Completed */}
          <button
            id="status-filter-completed"
            type="button"
            onClick={() => setStatusFilter('completed')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'completed'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'bg-white sm:bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200/90 sm:border-emerald-200/60'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>ส่งมอบสำเร็จ</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'completed'
                  ? 'bg-emerald-700 text-emerald-100'
                  : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {completedCount}
            </span>
          </button>

          {/* Delivered & Unpaid (ค้างชำระ) */}
          <button
            id="status-filter-payment-unpaid"
            type="button"
            onClick={() => setStatusFilter('payment_unpaid')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'payment_unpaid'
                ? 'bg-orange-600 text-white shadow-2xs'
                : 'bg-white sm:bg-orange-50 text-orange-800 hover:bg-orange-100 border border-orange-200/90 sm:border-orange-200/60'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>ค้างชำระ</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold tabular-nums ${
                statusFilter === 'payment_unpaid'
                  ? 'bg-orange-700 text-orange-100'
                  : 'bg-orange-100 text-orange-800'
              }`}
            >
              {unpaidDeliveredCount}
            </span>
          </button>

          {/* Delivered & Paid (ชำระแล้ว) */}
          <button
            id="status-filter-payment-paid"
            type="button"
            onClick={() => setStatusFilter('payment_paid')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'payment_paid'
                ? 'bg-teal-600 text-white shadow-2xs'
                : 'bg-white sm:bg-teal-50 text-teal-800 hover:bg-teal-100 border border-teal-200/90 sm:border-teal-200/60'
            }`}
          >
            <Banknote className="w-3.5 h-3.5 shrink-0" />
            <span>ชำระแล้ว</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold tabular-nums ${
                statusFilter === 'payment_paid'
                  ? 'bg-teal-700 text-teal-100'
                  : 'bg-teal-100 text-teal-800'
              }`}
            >
              {paidDeliveredCount}
            </span>
          </button>

          {/* Cancelled */}
          <button
            id="status-filter-cancelled"
            type="button"
            onClick={() => setStatusFilter('cancelled')}
            className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg sm:rounded-xl font-bold transition-all cursor-pointer select-none text-xs shrink-0 whitespace-nowrap ${
              statusFilter === 'cancelled'
                ? 'bg-rose-600 text-white shadow-2xs'
                : 'bg-white sm:bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200/90 sm:border-rose-200/60'
            }`}
          >
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>ยกเลิก</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                statusFilter === 'cancelled'
                  ? 'bg-rose-700 text-rose-100'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {cancelledCount}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Financial Summary Strip for ค้างชำระ / ชำระแล้ว Tabs */}
      {paymentTabTotals && (
        <div
          className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs tabular-nums ${
            statusFilter === 'payment_unpaid'
              ? 'bg-orange-50/80 border-orange-200/80 text-orange-950'
              : 'bg-teal-50/80 border-teal-200/80 text-teal-950'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {statusFilter === 'payment_unpaid' ? (
              <AlertCircle className="w-4 h-4 text-orange-600 shrink-0" />
            ) : (
              <Banknote className="w-4 h-4 text-teal-600 shrink-0" />
            )}
            <span className="font-bold truncate">
              {statusFilter === 'payment_unpaid'
                ? `สรุปรายการค้างชำระที่จัดส่งแล้ว (${paymentTabTotals.count.toLocaleString()} รายการ)`
                : `สรุปรายการชำระเงินแล้วที่จัดส่งแล้ว (${paymentTabTotals.count.toLocaleString()} รายการ)`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {statusFilter === 'payment_unpaid' ? (
              <>
                {paymentTabTotals.totalPaid > 0 && (
                  <span className="text-orange-800 font-semibold">
                    ชำระแล้วบางส่วน:{' '}
                    <span className="font-extrabold">
                      ฿{paymentTabTotals.totalPaid.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </span>
                )}
                <span className="font-bold text-orange-900">
                  ยอดค้างชำระรวม:{' '}
                  <span className="text-sm font-extrabold text-orange-700">
                    ฿{paymentTabTotals.totalRemaining.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </span>
              </>
            ) : (
              <span className="font-bold text-teal-900">
                ยอดรับชำระรวม:{' '}
                <span className="text-sm font-extrabold text-teal-700">
                  ฿{paymentTabTotals.totalPaid.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Orders List Content */}
      {filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl p-8 sm:p-12 text-center border border-slate-200/80 shadow-xs">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
            <Package className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
          <h3 className="text-base font-bold text-slate-800">
            {statusFilter === 'payment_unpaid'
              ? 'ไม่มีรายการค้างชำระ'
              : statusFilter === 'payment_paid'
                ? 'ยังไม่มีรายการที่ชำระแล้ว'
                : isOwnScope || ownerViewMode === 'mine'
                  ? 'ไม่พบออเดอร์ของคุณ'
                  : 'ไม่พบรายการออเดอร์ที่ค้นหา'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-sm mx-auto leading-relaxed">
            {statusFilter === 'payment_unpaid'
              ? 'ไม่พบออเดอร์ที่จัดส่งแล้วและยังมียอดค้างชำระในเงื่อนไขที่เลือก'
              : statusFilter === 'payment_paid'
                ? 'ไม่พบออเดอร์ที่จัดส่งแล้วและบันทึกการชำระเงินเรียบร้อยในเงื่อนไขที่เลือก'
                : isOwnScope || ownerViewMode === 'mine'
                  ? 'คุณยังไม่มีออเดอร์ในเงื่อนไขการค้นหานี้ สามารถกดปุ่มลงออเดอร์ใหม่ด้านบนเพื่อสร้างรายการได้ทันที'
                  : 'ลองปรับเปลี่ยนตัวกรองค้นหา หรือกดปุ่มลงออเดอร์ใหม่ด้านบน'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredOrders.slice(0, visibleCount).map((order, idx) => {
            const totalItemQty = (order.items || []).reduce((sum, it) => sum + (it.quantity || 1), 0);
            const itemsText = (order.items || []).map((it) => `${it.name} (x${it.quantity})`).join(', ');
            const freebiesText = (order.freebies || []).map((fb) => `${fb.name} (x${fb.quantity})`).join(', ');
            const paymentInfo = orderPaymentSummaryMap.get(order.id);

            return (
              <div
                key={order.id + '-' + idx}
                id={`order-item-${order.orderNumber}`}
                onClick={() => onSelectOrder(order)}
                className="content-auto group bg-white rounded-2xl border border-slate-200/90 hover:border-blue-400 hover:shadow-md hover:bg-blue-50/20 active:scale-[0.995] p-3.5 sm:p-4.5 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
              >
                {/* Left: Store Icon & Store Name (Primary) + Subtle Order Meta */}
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-blue-50 group-hover:bg-blue-100 text-blue-600 flex items-center justify-center shrink-0 border border-blue-100/80 transition-colors">
                    <Store className="w-5 h-5 text-blue-600" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base sm:text-lg font-bold text-slate-900 group-hover:text-blue-600 transition-colors truncate">
                        {order.customerName}
                      </h3>
                      {order.syncedToSheets && (
                        <span
                          title="บันทึกลง Google Sheets แล้ว"
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 shrink-0"
                        >
                          <BrandLogo brand="google-sheets" className="w-3 h-3 text-[#34A853]" /> Sheets
                        </span>
                      )}
                      {order.requireTaxInvoice && (
                        <span
                          title="ต้องการให้ออกใบกำกับภาษี"
                          className="inline-flex items-center text-[10px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200 shrink-0 shadow-2xs"
                        >
                          <Receipt className="w-3 h-3 mr-0.5 text-indigo-600" /> ใบกำกับภาษี
                        </span>
                      )}
                      {order.deliveryMode === 'multi_drop' &&
                        Array.isArray(order.deliveryStops) &&
                        order.deliveryStops.length >= 2 && (
                          <span
                            title={`ส่งหลายจุด ${order.deliveryStops.length} จุด (${
                              order.paymentCollectionMode === 'lump_sum'
                                ? `เก็บเงินรวมจุดที่ ${order.lumpSumStopNumber || 1}`
                                : 'แยกเก็บเงินแต่ละจุด'
                            })`}
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-800 bg-violet-50 px-1.5 py-0.5 rounded border border-violet-200 shrink-0 tabular-nums"
                          >
                            <MapPin className="w-3 h-3 text-violet-600" />
                            <span>
                              ส่ง {order.deliveryStops.length} จุด
                              {order.deliveryStops.some((s) => s.status === 'completed')
                                ? ` · ส่งแล้ว ${order.deliveryStops.filter((s) => s.status === 'completed').length}/${order.deliveryStops.length}`
                                : ''}
                            </span>
                            <span className="text-violet-600 font-semibold">
                              ·{' '}
                              {order.paymentCollectionMode === 'lump_sum'
                                ? `เก็บรวมจุด ${order.lumpSumStopNumber || 1}`
                                : 'แยกเก็บ'}
                            </span>
                          </span>
                        )}
                      {order.billNumber ? (
                        <span
                          title={`หมายเลขบิล: ${order.billNumber}`}
                          className="inline-flex items-center font-mono text-[10px] font-bold text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200 shrink-0"
                        >
                          บิล: {order.billNumber}
                        </span>
                      ) : order.status !== 'cancelled' ? (
                        <span
                          title="ยังไม่ได้ระบุหมายเลขบิล"
                          className="inline-flex items-center text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 shrink-0"
                        >
                          รอเปิดบิล
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                      <span className="font-semibold text-slate-700">
                        {order.orderNumber}
                      </span>
                      <span>•</span>
                      <span className="tabular-nums">
                        {formatThaiDateShort(order.createdAt, { shortYear: true })}
                      </span>
                      <span>•</span>
                      <span className="text-slate-600 font-medium">
                        {order.items?.length || 0} รายการ ({totalItemQty} ชิ้น)
                      </span>
                      {order.freebies && order.freebies.length > 0 && (
                        <span className="inline-flex items-center text-[10px] font-bold bg-emerald-50 text-emerald-700 px-1.5 py-0.2 rounded border border-emerald-200">
                          + แถม {order.freebies.length}
                        </span>
                      )}
                    </div>

                    {/* Accurate items preview */}
                    {itemsText && (
                      <p className="text-xs text-slate-600 mt-1.5 truncate max-w-xs sm:max-w-md">
                        <span className="font-semibold text-slate-700">สินค้า: </span>
                        <span>{itemsText}</span>
                        {freebiesText && (
                          <span className="text-emerald-600 font-medium ml-1.5">
                            [แถม: {freebiesText}]
                          </span>
                        )}
                      </p>
                    )}
                    {/* Unpaid reason note when available */}
                    {paymentInfo?.bucket === 'unpaid' && paymentInfo.unpaidReason && (
                      <p className="text-[11px] text-orange-700 font-medium mt-1 truncate max-w-xs sm:max-w-md">
                        หมายเหตุค้างชำระ: {paymentInfo.unpaidReason}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right: Delivery status badge, Payment status badge, Settle action, Net amount & Chevron */}
                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-end gap-2.5 sm:gap-3.5 shrink-0 pt-2 sm:pt-0 border-t border-slate-100 sm:border-t-0">
                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    {getStatusBadge(order.status, 'sm')}
                    {paymentInfo && (
                      paymentInfo.bucket === 'unpaid' ? (
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-orange-50 text-orange-800 border border-orange-200 shrink-0 whitespace-nowrap tabular-nums"
                          title={
                            paymentInfo.subStatus === 'partial'
                              ? `ชำระแล้ว ฿${paymentInfo.paidAmount.toLocaleString()} / ค้าง ฿${paymentInfo.remainingAmount.toLocaleString()}`
                              : `ยอดค้างชำระ ฿${paymentInfo.remainingAmount.toLocaleString()}`
                          }
                        >
                          <AlertCircle className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                          <span>
                            {paymentInfo.subStatus === 'partial'
                              ? `จ่ายบางส่วน · ค้าง ฿${paymentInfo.remainingAmount.toLocaleString()}`
                              : `ค้างชำระ ฿${paymentInfo.remainingAmount.toLocaleString()}`}
                          </span>
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200 shrink-0 whitespace-nowrap"
                        >
                          <Banknote className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          <span>
                            ชำระแล้ว
                            {paymentInfo.lastPaymentMethod === 'cash'
                              ? ' (เงินสด)'
                              : paymentInfo.lastPaymentMethod === 'transfer'
                                ? ' (โอน)'
                                : ''}
                          </span>
                        </span>
                      )
                    )}
                  </div>

                  {paymentInfo?.bucket === 'unpaid' && canSettleOrder(order) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openSettleModal(order, paymentInfo);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-bold shadow-xs transition-all cursor-pointer shrink-0 whitespace-nowrap"
                      title="อัปโหลดหลักฐานการรับเงินและอัปเดตสถานะชำระแล้ว"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>รับชำระ / แนบสลิป</span>
                    </button>
                  )}

                  <div className="flex items-center gap-2 ml-auto sm:ml-0 shrink-0">
                    <div className="text-right shrink-0">
                      <span className="text-[10px] text-slate-400 block leading-tight">
                        {statusFilter === 'payment_unpaid' && paymentInfo
                          ? 'ยอดค้างชำระ'
                          : 'ยอดสุทธิ'}
                      </span>
                      <span
                        className={`text-base sm:text-lg font-extrabold tracking-tight tabular-nums ${
                          statusFilter === 'payment_unpaid' && paymentInfo
                            ? 'text-orange-700'
                            : 'text-blue-700'
                        }`}
                      >
                        ฿
                        {(statusFilter === 'payment_unpaid' && paymentInfo
                          ? paymentInfo.remainingAmount
                          : order.netAmount ?? 0
                        ).toLocaleString()}
                      </span>
                    </div>

                    <div className="p-1 rounded-lg text-slate-400 group-hover:text-blue-600 group-hover:bg-blue-50 transition-colors shrink-0">
                      <ChevronRight className="w-5 h-5 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {filteredOrders.length > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 25)}
              className="w-full py-3 px-4 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold rounded-xl text-xs sm:text-sm transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer mt-3"
            >
              <span>แสดงรายการเพิ่มเติม (+25 จากทั้งหมด {filteredOrders.length} รายการ)</span>
            </button>
          )}
        </div>
      )}

      {/* ==================== MODAL: บันทึกรับชำระยอดค้าง (จากหน้าการ์ดออเดอร์) ==================== */}
      {settleOrder && settleSummary && (() => {
        const openRecs = activeSettleOpenReceivables;
        const isMultiDropOpen = openRecs.length > 1;
        const isBulkAll = isMultiDropOpen && settleMultiMode === 'all';
        const displayExpected = isBulkAll
          ? roundCurrency(openRecs.reduce((s, r) => s + Number(r.expectedAmount || 0), 0))
          : activeSingleReceivable
            ? activeSingleReceivable.expectedAmount
            : settleSummary.expectedAmount;
        const displayPaid = isBulkAll
          ? roundCurrency(openRecs.reduce((s, r) => s + Number(r.paidAmount || 0), 0))
          : activeSingleReceivable
            ? activeSingleReceivable.paidAmount
            : settleSummary.paidAmount;
        const displayRemaining = isBulkAll
          ? roundCurrency(openRecs.reduce((s, r) => s + Number(r.remainingAmount || 0), 0))
          : activeSingleReceivable
            ? activeSingleReceivable.remainingAmount
            : settleSummary.remainingAmount;
        const parsedInputAmt = Number(String(settleAmountInput || '').replace(/,/g, ''));

        return (
          <div className="fixed inset-0 z-[1200] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-hidden flex flex-col border border-slate-200">
              <div className="px-6 py-4 bg-gradient-to-r from-emerald-600 to-teal-600 text-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold flex items-center gap-2">
                    <Banknote className="w-5 h-5 shrink-0" />
                    <span>บันทึกรับชำระยอดค้าง</span>
                  </h3>
                  <p className="text-xs text-emerald-100 mt-0.5 truncate">
                    #{settleOrder.orderNumber} · {settleOrder.customerName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeSettleModal}
                  disabled={isSubmittingSettle}
                  className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                {/* Multi-drop mode switcher when > 1 open unpaid stop */}
                {isMultiDropOpen && (
                  <div className="space-y-2.5">
                    <label className="text-xs font-extrabold text-slate-700 block">
                      ออเดอร์นี้มียอดค้าง {openRecs.length} จุดส่ง เลือกรูปแบบการรับชำระ
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSettleMultiMode('single');
                          setSettleErrorMsg('');
                          if (activeSingleReceivable) {
                            setSettleAmountInput(String(activeSingleReceivable.remainingAmount));
                          }
                        }}
                        className={`px-3 py-2.5 rounded-xl border-2 text-xs font-bold transition cursor-pointer ${
                          settleMultiMode === 'single'
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        เลือกชำระทีละจุด
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSettleMultiMode('all');
                          setSettleErrorMsg('');
                        }}
                        className={`px-3 py-2.5 rounded-xl border-2 text-xs font-bold transition cursor-pointer ${
                          settleMultiMode === 'all'
                            ? 'bg-indigo-50 border-indigo-500 text-indigo-800 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        ปิดยอดค้างทุกจุดพร้อมกัน ({openRecs.length} จุด)
                      </button>
                    </div>

                    {settleMultiMode === 'single' ? (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                        {openRecs.map((rec) => {
                          const isSelected = activeSingleReceivable?.orderKey === rec.orderKey;
                          return (
                            <button
                              key={rec.orderKey}
                              type="button"
                              onClick={() => handleSelectSettleStop(rec)}
                              className={`w-full text-left px-3 py-2 rounded-xl border transition flex items-center justify-between gap-2 cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-50/90 border-emerald-400 ring-1 ring-emerald-300'
                                  : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-extrabold text-slate-800 truncate">
                                  #{rec.orderKey}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {rec.customerName}
                                </p>
                              </div>
                              <div className="text-right shrink-0 tabular-nums">
                                <p className="text-xs font-extrabold text-rose-700">
                                  ค้าง {formatBaht(rec.remainingAmount)}
                                </p>
                                {rec.paidAmount > 0 && (
                                  <p className="text-[10px] text-emerald-700 font-semibold">
                                    จ่ายแล้ว {formatBaht(rec.paidAmount)}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-1.5">
                        <p className="text-[11px] font-bold text-indigo-900">
                          รายการที่จะปิดยอดเต็มพร้อมกันด้วยหลักฐานชุดนี้:
                        </p>
                        <div className="space-y-1 max-h-32 overflow-y-auto">
                          {openRecs.map((rec) => (
                            <div
                              key={rec.orderKey}
                              className="flex items-center justify-between text-xs bg-white/90 rounded-lg px-2.5 py-1.5 border border-indigo-100 tabular-nums"
                            >
                              <span className="font-bold text-slate-700 truncate pr-2">
                                #{rec.orderKey} · {rec.customerName}
                              </span>
                              <span className="font-extrabold text-indigo-800 shrink-0">
                                {formatBaht(rec.remainingAmount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Amount summary bar */}
                <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <p className="text-[11px] font-bold text-slate-500">ยอดบิล</p>
                    <p className="text-sm font-extrabold text-slate-800 mt-0.5">
                      {formatBaht(displayExpected)}
                    </p>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                    <p className="text-[11px] font-bold text-emerald-700">ชำระแล้ว</p>
                    <p className="text-sm font-extrabold text-emerald-800 mt-0.5">
                      {formatBaht(displayPaid)}
                    </p>
                  </div>
                  <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                    <p className="text-[11px] font-bold text-rose-700">คงเหลือค้างชำระ</p>
                    <p className="text-sm font-extrabold text-rose-800 mt-0.5">
                      {formatBaht(displayRemaining)}
                    </p>
                  </div>
                </div>

                {/* Amount input (single stop or single order) */}
                {!isBulkAll ? (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-extrabold text-slate-700">
                        จำนวนเงินที่รับชำระครั้งนี้ (บาท) <span className="text-rose-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSettleAmountInput(String(displayRemaining));
                          setSettleErrorMsg('');
                        }}
                        className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        ใส่ยอดเต็ม ({formatBaht(displayRemaining)})
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={settleAmountInput}
                      onChange={(e) => {
                        setSettleAmountInput(e.target.value);
                        setSettleErrorMsg('');
                      }}
                      placeholder="ระบุจำนวนเงิน (รองรับจ่ายบางส่วนหรือเต็มจำนวน)"
                      className="w-full px-3.5 py-2.5 text-base font-extrabold text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 tabular-nums"
                    />
                    {Number.isFinite(parsedInputAmt) &&
                      parsedInputAmt > 0 &&
                      parsedInputAmt < displayRemaining - 0.005 && (
                        <p className="text-[11px] font-semibold text-amber-700 mt-1 tabular-nums">
                          เป็นการชำระบางส่วน · ยอดคงเหลือหลังบันทึก:{' '}
                          {formatBaht(Math.max(displayRemaining - parsedInputAmt, 0))}
                        </p>
                      )}
                    {Number.isFinite(parsedInputAmt) &&
                      parsedInputAmt > displayRemaining + 0.005 && (
                        <p className="text-[11px] font-bold text-amber-700 mt-1">
                          ยอดที่กรอกสูงกว่ายอดคงเหลือค้างชำระ (ระบบจะปรับสถานะเป็นชำระแล้วเมื่อยอดรับรวมครบ)
                        </p>
                      )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between tabular-nums">
                    <span className="text-xs font-extrabold text-emerald-900">
                      ยอดรับชำระรวม ({openRecs.length} จุด)
                    </span>
                    <span className="text-base font-extrabold text-emerald-700">
                      {formatBaht(displayRemaining)}
                    </span>
                  </div>
                )}

                {/* Payment Method */}
                <div>
                  <label className="text-xs font-extrabold text-slate-700 block mb-1.5">
                    ช่องทางการรับชำระ <span className="text-rose-500">*</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSettleMethod('transfer')}
                      className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 text-xs font-extrabold transition cursor-pointer ${
                        settleMethod === 'transfer'
                          ? 'bg-sky-50 border-sky-500 text-sky-800 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Landmark className="w-4 h-4" />
                      <span>โอนเงิน</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSettleMethod('cash')}
                      className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 text-xs font-extrabold transition cursor-pointer ${
                        settleMethod === 'cash'
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Banknote className="w-4 h-4" />
                      <span>เงินสด</span>
                    </button>
                  </div>
                </div>

                {/* Mandatory Proof Photo */}
                <div>
                  <label className="text-xs font-extrabold text-slate-700 block mb-1.5">
                    แนบรูปหลักฐานการรับเงิน (บังคับ 1 รูป) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    ref={settleCameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectSettlePhoto(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={settleGalleryRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleSelectSettlePhoto(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />

                  {settlePhotoDataUrl ? (
                    <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-50">
                      <img
                        src={settlePhotoDataUrl}
                        alt="หลักฐานการรับชำระ"
                        onClick={() => setSettleLightboxUrl(settlePhotoDataUrl)}
                        className="w-full max-h-56 object-contain bg-slate-900/5 cursor-zoom-in"
                      />
                      <button
                        type="button"
                        onClick={() => setSettlePhotoDataUrl('')}
                        className="absolute top-2 right-2 p-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white shadow-md cursor-pointer"
                        title="ลบรูปเพื่อเลือกใหม่"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => settleCameraRef.current?.click()}
                        className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 hover:bg-emerald-50 text-emerald-700 font-bold text-xs transition cursor-pointer"
                      >
                        <Camera className="w-5 h-5" />
                        <span>ถ่ายรูปหลักฐาน</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => settleGalleryRef.current?.click()}
                        className="flex flex-col items-center justify-center gap-1.5 py-4 px-3 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100 text-slate-700 font-bold text-xs transition cursor-pointer"
                      >
                        <Upload className="w-5 h-5" />
                        <span>เลือกรูปจากเครื่อง</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Note */}
                <div>
                  <label className="text-xs font-extrabold text-slate-700 block mb-1">
                    หมายเหตุเพิ่มเติม (ถ้ามี)
                  </label>
                  <input
                    type="text"
                    value={settleNote}
                    onChange={(e) => setSettleNote(e.target.value)}
                    placeholder="เช่น ลูกค้าโอนปิดบิลผ่านบัญชีบริษัท / รับเงินสดหน้างาน..."
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
                  />
                </div>

                {/* Inline error alert */}
                {settleErrorMsg && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{settleErrorMsg}</span>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeSettleModal}
                  disabled={isSubmittingSettle}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitSettlement()}
                  disabled={isSubmittingSettle}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingSettle ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>กำลังอัปโหลดและบันทึก...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {isBulkAll
                          ? `ยืนยันปิดยอดทุกจุด (${openRecs.length} จุด)`
                          : 'ยืนยันรับชำระเงิน'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== LIGHTBOX: ดูรูปหลักฐานขยาย ==================== */}
      {settleLightboxUrl && (
        <div
          className="fixed inset-0 z-[1300] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSettleLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setSettleLightboxUrl(null)}
            className="absolute top-4 right-4 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={settleLightboxUrl}
            alt="หลักฐานการรับชำระขยาย"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
});
