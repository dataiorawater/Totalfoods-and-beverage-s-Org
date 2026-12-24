import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  FileText,
  Package,
  RefreshCw,
  Share2,
  Truck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  FleetVehicle,
  OnlineDeliveryPodRecord,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import {
  fetchAllDeliveryPlansFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  fetchOnlineTaxInvoicesFromSheet,
  loadLocalOnlineDeliveryPods,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveLocalOnlineDeliveryPods,
} from '../services/googleSheets';
import { getDriveImageDisplayUrl } from '../services/googleDrive';
import { hasPermission } from '../services/permissions';
import {
  applyDeliveryPlanRealtimeDelta,
  applyPodRealtimeDelta,
  isSupabaseOnlineOpsPrimaryActive,
  subscribeOnlineOpsRealtime,
} from '../services/onlineOpsSupabaseService';
import {
  OnlineDeliveryStatus,
  OnlineGroupedOrder,
  OnlineOrderRawRow,
  groupOnlineOrdersByPostalCode,
  isSavedTruckPlanRow,
  loadSkuPackRules,
} from '../utils/onlineOrderCsv';
import {
  ShopeeTaxInvoiceRecord,
  loadLocalShopeeTaxInvoices,
  mergeShopeeTaxInvoices,
  normalizeShopeeOrderNumber,
} from '../utils/shopeeTaxInvoice';
import { getTodayBangkokIso, normalizeMatchToken } from '../utils/commonHelpers';

interface DriverDeliverySummaryViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  sheetsConfig: SheetsConfig;
  sheetsConnected: boolean;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
  onNavigateToDriverJobs?: () => void;
  onNavigateToOnlineDelivery?: () => void;
}

function formatThaiShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m - 1) % 12]} ${y + 543}`;
}

function resolvePreviewImageSrc(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('data:')) return rawUrl;
  return getDriveImageDisplayUrl(rawUrl, 800) || rawUrl;
}

function computeOrderWaterBreakdown(order: OnlineGroupedOrder): {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  nonWaterQty: number;
} {
  let qty350ml = 0;
  let qty600ml = 0;
  let qty1500ml = 0;
  let nonWaterQty = 0;

  for (const it of order.items) {
    if (it.isNonWater || it.totalPacks <= 0) {
      nonWaterQty += it.quantity || 0;
      continue;
    }
    const skuUpper = String(it.sku || '').trim().toUpperCase();
    const nameLower = String(it.productName || '').trim().toLowerCase();

    if (
      skuUpper.startsWith('IORA013') ||
      nameLower.includes('คละ 3') ||
      nameLower.includes('3 ไซส์') ||
      nameLower.includes('คละขนาด')
    ) {
      const third = Math.floor(it.totalPacks / 3);
      const rem = it.totalPacks - third * 3;
      qty350ml += third;
      qty600ml += third + rem;
      qty1500ml += third;
    } else if (skuUpper.startsWith('IORA001') || nameLower.includes('350')) {
      qty350ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA009') || nameLower.includes('1500') || nameLower.includes('1.5')) {
      qty1500ml += it.totalPacks;
    } else if (skuUpper.startsWith('IORA005') || nameLower.includes('600')) {
      qty600ml += it.totalPacks;
    } else {
      qty600ml += it.totalPacks;
    }
  }

  return { qty350ml, qty600ml, qty1500ml, nonWaterQty };
}

export const DriverDeliverySummaryView: React.FC<DriverDeliverySummaryViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  sheetsConfig,
  sheetsConnected,
  onShowToast,
  onNavigateToDriverJobs,
  onNavigateToOnlineDelivery,
}) => {
  const canViewAllDrivers = useMemo(
    () => hasPermission(currentUser, 'driver_jobs:view_all', roleList),
    [currentUser, roleList]
  );
  const canOpenOnlineDelivery = useMemo(
    () => hasPermission(currentUser, 'online_delivery:view', roleList),
    [currentUser, roleList]
  );

  const [selectedDate, setSelectedDate] = useState<string>(getTodayBangkokIso);
  const [allPlanRows, setAllPlanRows] = useState<OnlineOrderRawRow[]>([]);
  const [podRecords, setPodRecords] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );
  const [taxInvoiceMap, setTaxInvoiceMap] = useState<Map<string, ShopeeTaxInvoiceRecord>>(() => {
    const localList = loadLocalShopeeTaxInvoices();
    const map = new Map<string, ShopeeTaxInvoiceRecord>();
    localList.forEach((rec) => {
      const k = normalizeShopeeOrderNumber(rec.orderNumber);
      if (k) map.set(k, rec);
    });
    return map;
  });

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [adminDriverFilter, setAdminDriverFilter] = useState<string>('__all__');
  const [copiedFlag, setCopiedFlag] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [isFullHistoryLoaded, setIsFullHistoryLoaded] = useState<boolean>(false);
  const isFullHistoryLoadedRef = useRef<boolean>(false);

  const driverIdentity = useMemo(() => {
    const nameTok = normalizeMatchToken(currentUser.name);
    const usernameTok = normalizeMatchToken(currentUser.username);
    const matchedVehicles = fleetVehicles.filter((v) => {
      const vDriver = normalizeMatchToken(v.driverName);
      if (!vDriver) return false;
      return (
        (nameTok && (vDriver === nameTok || vDriver.includes(nameTok) || nameTok.includes(vDriver))) ||
        (usernameTok && (vDriver === usernameTok || vDriver.includes(usernameTok)))
      );
    });

    const tokens = new Set<string>();
    if (nameTok) tokens.add(nameTok);
    if (usernameTok) tokens.add(usernameTok);
    matchedVehicles.forEach((v) => {
      const plate = normalizeMatchToken(v.plateNumber);
      const drv = normalizeMatchToken(v.driverName);
      if (plate) tokens.add(plate);
      if (drv) tokens.add(drv);
    });

    return {
      tokens: Array.from(tokens),
      primaryPlate: matchedVehicles[0]?.plateNumber || '',
    };
  }, [currentUser.name, currentUser.username, fleetVehicles]);

  const matchesCurrentDriver = useCallback(
    (assignedDriverRaw?: string): boolean => {
      const assigned = normalizeMatchToken(assignedDriverRaw);
      if (!assigned) return false;
      for (const tok of driverIdentity.tokens) {
        if (!tok) continue;
        if (assigned === tok) return true;
        if (tok.length >= 3 && assigned.length >= 3 && (assigned.includes(tok) || tok.includes(assigned))) {
          return true;
        }
      }
      return false;
    },
    [driverIdentity.tokens]
  );

  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  const loadData = useCallback(
    async (silent = false, includeAllHistory = false) => {
      const useSupabase = await isSupabaseOnlineOpsPrimaryActive();
      if (!onlineOpsSpreadsheetId && !useSupabase) {
        setLoadError('ยังไม่ได้เชื่อมต่อฐานข้อมูลจัดส่งออนไลน์ กรุณาติดต่อผู้ดูแลระบบ');
        return;
      }
      const shouldLoadAll = includeAllHistory || isFullHistoryLoadedRef.current;
      const fetchOpts = {
        includeAllHistory: shouldLoadAll,
        bypassCache: !silent || includeAllHistory,
      };
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const [planRows, remotePodsResult, remoteTax] = await Promise.all([
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId, fetchOpts),
          fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId, {
            ...fetchOpts,
            throwOnError: true,
          }).catch(() => null),
          fetchOnlineTaxInvoicesFromSheet(onlineOpsSpreadsheetId).catch(() => []),
        ]);

        setAllPlanRows(planRows);
        if (includeAllHistory) {
          isFullHistoryLoadedRef.current = true;
          setIsFullHistoryLoaded(true);
        }

        const mergedPods = mergeOnlineDeliveryPods(
          remotePodsResult ?? [],
          loadLocalOnlineDeliveryPods(),
          { remoteAuthoritative: remotePodsResult !== null }
        );
        setPodRecords(mergedPods);
        saveLocalOnlineDeliveryPods(mergedPods);

        if (remoteTax.length > 0) {
          setTaxInvoiceMap((prev) => {
            const mergedList = mergeShopeeTaxInvoices(Array.from(prev.values()), remoteTax);
            const nextMap = new Map<string, ShopeeTaxInvoiceRecord>();
            mergedList.forEach((rec) => {
              const k = normalizeShopeeOrderNumber(rec.orderNumber);
              if (k) nextMap.set(k, rec);
            });
            return nextMap;
          });
        }

        const todayIso = getTodayBangkokIso();
        const savedPlanRowsOnly = planRows.filter((r) => isSavedTruckPlanRow(r));
        setSelectedDate((prevDate) => {
          const hasRowsForPrev = savedPlanRowsOnly.some((r) => r.planDate === prevDate);
          if (hasRowsForPrev) return prevDate;
          const driverScoped = canViewAllDrivers
            ? savedPlanRowsOnly
            : savedPlanRowsOnly.filter((r) => matchesCurrentDriver(r.assignedDriver));
          const availableDates = Array.from(
            new Set(driverScoped.map((r) => r.planDate).filter((d): d is string => Boolean(d)))
          ).sort((a, b) => b.localeCompare(a));
          if (availableDates.includes(todayIso)) return todayIso;
          return availableDates[0] || prevDate;
        });

        setLastRefreshedAt(
          new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
        );
      } catch (err: any) {
        setLoadError(err?.message || 'ไม่สามารถโหลดข้อมูลสรุปผลการจัดส่งได้');
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [onlineOpsSpreadsheetId, canViewAllDrivers, matchesCurrentDriver]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Realtime cross-device delta updates from Supabase (plan, POD, tax invoices) — zero full-table refetch!
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    let planFlushTimer: number | null = null;
    const pendingPlanDeltas: Array<{
      table: 'online_delivery_plan' | 'sales_delivery_plan';
      type: 'INSERT' | 'UPDATE' | 'DELETE';
      record?: OnlineOrderRawRow;
      deletedId?: number;
    }> = [];

    const flushPlanDeltas = () => {
      planFlushTimer = null;
      if (!active || pendingPlanDeltas.length === 0) return;
      const batch = pendingPlanDeltas.splice(0, pendingPlanDeltas.length);
      setAllPlanRows((prev) => {
        let next = prev;
        for (const item of batch) {
          next = applyDeliveryPlanRealtimeDelta(
            next,
            item.table,
            item.type,
            item.record,
            item.deletedId
          );
        }
        return next;
      });
    };

    void isSupabaseOnlineOpsPrimaryActive().then((isPrimary) => {
      if (!active || !isPrimary) return;
      unsubscribe = subscribeOnlineOpsRealtime({
        onDeliveryPlanEvent: (table, type, record, deletedId) => {
          if (!active) return;
          pendingPlanDeltas.push({ table, type, record, deletedId });
          if (planFlushTimer === null) {
            planFlushTimer = window.setTimeout(flushPlanDeltas, 200);
          }
        },
        onPodEvent: (type, record, deletedId) => {
          if (!active) return;
          setPodRecords((prev) => {
            const next = applyPodRealtimeDelta(prev, type, record, deletedId);
            saveLocalOnlineDeliveryPods(next);
            return next;
          });
        },
        onTaxInvoiceEvent: (type, record, deletedOrder) => {
          if (!active) return;
          setTaxInvoiceMap((prev) => {
            const next = new Map(prev);
            if (type === 'DELETE' && deletedOrder) {
              next.delete(normalizeShopeeOrderNumber(deletedOrder));
              return next;
            }
            if (record && record.orderNumber) {
              const key = normalizeShopeeOrderNumber(record.orderNumber);
              if (key) next.set(key, record);
            }
            return next;
          });
        },
      });
    });

    return () => {
      active = false;
      if (planFlushTimer !== null) window.clearTimeout(planFlushTimer);
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const availablePlanDates = useMemo(() => {
    const dispatchedRows = allPlanRows.filter((r) => isSavedTruckPlanRow(r));
    const scoped = canViewAllDrivers
      ? dispatchedRows
      : dispatchedRows.filter((r) => matchesCurrentDriver(r.assignedDriver));
    const dateCounts = new Map<string, number>();
    for (const r of scoped) {
      if (!r.planDate) continue;
      dateCounts.set(r.planDate, (dateCounts.get(r.planDate) || 0) + 1);
    }
    return Array.from(dateCounts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 7)
      .map(([date, rowCount]) => ({ date, rowCount }));
  }, [allPlanRows, canViewAllDrivers, matchesCurrentDriver]);

  const dateRows = useMemo(
    () =>
      allPlanRows.filter(
        (r) => r.planDate === selectedDate && isSavedTruckPlanRow(r)
      ),
    [allPlanRows, selectedDate]
  );

  const dateDriverOptions = useMemo(() => {
    const map = new Map<string, number>();
    const seenOrders = new Set<string>();
    for (const r of dateRows) {
      const drv = String(r.assignedDriver || '').trim();
      if (!drv) continue;
      const ordKey = `${drv}::${String(r.orderNumber || '').toUpperCase()}`;
      if (seenOrders.has(ordKey)) continue;
      seenOrders.add(ordKey);
      map.set(drv, (map.get(drv) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, stopCount]) => ({ name, stopCount }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  }, [dateRows]);

  const scopedDateRows = useMemo(() => {
    if (!canViewAllDrivers) {
      return dateRows.filter((r) => matchesCurrentDriver(r.assignedDriver));
    }
    if (adminDriverFilter === '__all__') {
      return dateRows.filter((r) => Boolean(String(r.assignedDriver || '').trim()));
    }
    return dateRows.filter((r) => String(r.assignedDriver || '').trim() === adminDriverFilter);
  }, [dateRows, canViewAllDrivers, matchesCurrentDriver, adminDriverFilter]);

  const groupedStops = useMemo(() => {
    const skuRules = loadSkuPackRules();
    const { groupedOrders } = groupOnlineOrdersByPostalCode(scopedDateRows, {
      planDateIso: selectedDate,
      skuRules,
    });
    return [...groupedOrders].sort((a, b) => {
      const routeCmp = (a.assignedRoute || '').localeCompare(b.assignedRoute || '', 'th');
      if (routeCmp !== 0) return routeCmp;
      const zipCmp = (a.postalCode || '').localeCompare(b.postalCode || '');
      if (zipCmp !== 0) return zipCmp;
      const slaCmp = (a.sla?.priorityRank ?? 3) - (b.sla?.priorityRank ?? 3);
      if (slaCmp !== 0) return slaCmp;
      return a.orderNumber.localeCompare(b.orderNumber);
    });
  }, [scopedDateRows, selectedDate]);

  const podByOrderKey = useMemo(() => {
    const map = new Map<string, OnlineDeliveryPodRecord>();
    for (const p of podRecords) {
      if (p.planDate && p.planDate !== selectedDate) continue;
      const key = String(p.orderNumber || '').trim().toUpperCase();
      if (!key) continue;
      if (!map.has(key)) map.set(key, p);
    }
    return map;
  }, [podRecords, selectedDate]);

  const getEffectiveStatus = useCallback(
    (ord: OnlineGroupedOrder): OnlineDeliveryStatus => {
      const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      if (pod?.status === 'completed') return 'completed';
      if (ord.deliveryStatus === 'cancelled') return 'cancelled';
      if (pod?.status === 'cancelled') return 'cancelled';
      if (
        pod?.status === 'deferred' &&
        pod.sheetsRowIndex &&
        (ord.deliveryStatus === 'pending' ||
          ord.deliveryStatus === 'delivering' ||
          ord.deliveryStatus === 'carryover')
      ) {
        return ord.deliveryStatus;
      }
      if (pod) return pod.status;
      return ord.deliveryStatus || 'pending';
    },
    [podByOrderKey]
  );

  // Full summary metrics + water size & platform breakdowns
  const summary = useMemo(() => {
    let totalStops = groupedStops.length;
    let completed = 0;
    let deferred = 0;
    let cancelled = 0;
    let pending = 0;
    let totalPacks = 0;
    let completedPacks = 0;
    let pendingPacks = 0;
    let taxInvoiceTotal = 0;
    let taxInvoiceCompleted = 0;
    let syncedCompletedJobsCount = 0;

    const waterTotals = {
      ml350: { total: 0, done: 0 },
      ml600: { total: 0, done: 0 },
      ml1500: { total: 0, done: 0 },
      other: { total: 0, done: 0 },
    };

    const platformMap = new Map<string, { total: number; done: number; packs: number }>();
    const issueList: Array<{ order: OnlineGroupedOrder; pod?: OnlineDeliveryPodRecord; status: OnlineDeliveryStatus }> = [];
    const completedList: Array<{ order: OnlineGroupedOrder; pod?: OnlineDeliveryPodRecord }> = [];

    for (const ord of groupedStops) {
      const st = getEffectiveStatus(ord);
      const pod = podByOrderKey.get(ord.orderNumber.trim().toUpperCase());
      const matchedTax = taxInvoiceMap.get(normalizeShopeeOrderNumber(ord.orderNumber));
      const needsTax = Boolean(matchedTax || ord.noteFlags?.needsTaxInvoice);
      const wb = computeOrderWaterBreakdown(ord);

      totalPacks += ord.totalPacks;
      waterTotals.ml350.total += wb.qty350ml;
      waterTotals.ml600.total += wb.qty600ml;
      waterTotals.ml1500.total += wb.qty1500ml;
      waterTotals.other.total += wb.nonWaterQty;

      const platName = ord.platform || 'ออนไลน์';
      const platEntry = platformMap.get(platName) || { total: 0, done: 0, packs: 0 };
      platEntry.total += 1;
      platEntry.packs += ord.totalPacks;

      if (needsTax) taxInvoiceTotal += 1;

      if (st === 'completed') {
        completed += 1;
        completedPacks += ord.totalPacks;
        platEntry.done += 1;
        waterTotals.ml350.done += wb.qty350ml;
        waterTotals.ml600.done += wb.qty600ml;
        waterTotals.ml1500.done += wb.qty1500ml;
        waterTotals.other.done += wb.nonWaterQty;
        if (needsTax) taxInvoiceCompleted += 1;
        if (pod?.syncedCompletedJobs) syncedCompletedJobsCount += 1;
        completedList.push({ order: ord, pod });
      } else if (st === 'deferred') {
        deferred += 1;
        issueList.push({ order: ord, pod, status: st });
      } else if (st === 'cancelled') {
        cancelled += 1;
        issueList.push({ order: ord, pod, status: st });
      } else {
        pending += 1;
        pendingPacks += ord.totalPacks;
      }

      platformMap.set(platName, platEntry);
    }

    // Also include deferred PODs recorded on selectedDate ONLY when the order still exists in OnlineDeliveryPlan
    // and was genuinely moved forward to a later date (> selectedDate) rather than deleted, returned to staging on
    // selectedDate, or reassigned to another driver on selectedDate.
    const planRowsByOrderNum = new Map<string, OnlineOrderRawRow[]>();
    for (const r of allPlanRows) {
      const k = String(r.orderNumber || '').trim().toUpperCase();
      if (!k) continue;
      const list = planRowsByOrderNum.get(k) || [];
      list.push(r);
      planRowsByOrderNum.set(k, list);
    }

    const seenOrderNums = new Set(
      groupedStops.map((o) => String(o.orderNumber || '').trim().toUpperCase())
    );
    for (const pod of podRecords) {
      if (pod.planDate !== selectedDate || pod.status !== 'deferred') continue;
      const normNum = String(pod.orderNumber || '').trim().toUpperCase();
      if (!normNum || seenOrderNums.has(normNum)) continue;

      // Respect driver filter scope
      if (!canViewAllDrivers) {
        if (!matchesCurrentDriver(pod.driverName)) continue;
      } else if (adminDriverFilter !== '__all__') {
        if (String(pod.driverName || '').trim() !== adminDriverFilter) continue;
      }

      // Cross-check against live OnlineDeliveryPlan so deleted/reassigned/same-day-unstaged orders never ghost-count
      if (allPlanRows.length > 0) {
        const matchedPlanRows = planRowsByOrderNum.get(normNum);
        if (!matchedPlanRows || matchedPlanRows.length === 0) continue;
        const stillOnSelectedDate = matchedPlanRows.some((r) => r.planDate === selectedDate);
        if (stillOnSelectedDate) continue;
        const movedToFutureDate = matchedPlanRows.some((r) => (r.planDate || '') > selectedDate);
        if (!movedToFutureDate) continue;
      }

      seenOrderNums.add(normNum);
      totalStops += 1;
      deferred += 1;
      totalPacks += pod.totalPacks || 0;
      waterTotals.ml350.total += pod.qty350ml || 0;
      waterTotals.ml600.total += pod.qty600ml || 0;
      waterTotals.ml1500.total += pod.qty1500ml || 0;
      if (pod.needsTaxInvoice) taxInvoiceTotal += 1;

      const platName = pod.platform || 'ออนไลน์';
      const platEntry = platformMap.get(platName) || { total: 0, done: 0, packs: 0 };
      platEntry.total += 1;
      platEntry.packs += pod.totalPacks || 0;
      platformMap.set(platName, platEntry);

      const syntheticOrder: OnlineGroupedOrder = {
        orderGroupKey: pod.orderGroupKey || pod.orderNumber,
        orderNumber: pod.orderNumber,
        hasScientificOrderId: false,
        platform: pod.platform || 'ออนไลน์',
        orderTime: '',
        recipientName: pod.recipientName || '-',
        phone: pod.phone || '',
        address: pod.address || '',
        city: pod.district || '',
        postalCode: pod.postalCode || '',
        rawPostalCode: pod.postalCode || '',
        buyerNote: '',
        sellerNote: pod.driverNote || '',
        assignedRoute: pod.assignedRoute || '',
        assignedDriver: pod.driverName || '',
        deliveryStatus: 'deferred',
        items: [],
        totalQuantity: pod.totalPacks || 0,
        totalPacks: pod.totalPacks || 0,
        isMasked: false,
        isNonWaterOnly: false,
        missingFromLatestUpload: false,
        sheetsRowIndices: [],
        isSavedToSheets: true,
        sla: {
          orderDateIso: null,
          businessDaysElapsed: null,
          priority: 'unknown',
          priorityRank: 3,
          shortLabel: '-',
          detailLabel: '',
          isOverdue: false,
        },
        noteFlags: {
          needsTaxInvoice: Boolean(pod.needsTaxInvoice),
          weekdayOfficeHoursOnly: false,
          callBeforeDelivery: false,
        },
        carryoverMeta: {
          round: 0,
          isCarryover: false,
          isRepeated: false,
          cleanSellerNote: '',
          shortBadgeLabel: '',
          detailLabel: '',
        },
      };
      issueList.push({ order: syntheticOrder, pod, status: 'deferred' });
    }

    // Sort completed list by deliveredAt descending (latest first)
    completedList.sort((a, b) =>
      String(b.pod?.deliveredAt || '').localeCompare(String(a.pod?.deliveredAt || ''))
    );

    const progressPct = totalStops > 0 ? Math.round((completed / totalStops) * 100) : 0;
    const platforms = Array.from(platformMap.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.total - a.total);

    return {
      totalStops,
      completed,
      deferred,
      cancelled,
      issues: deferred + cancelled,
      pending,
      totalPacks,
      completedPacks,
      pendingPacks,
      progressPct,
      taxInvoiceTotal,
      taxInvoiceCompleted,
      syncedCompletedJobsCount,
      waterTotals,
      platforms,
      issueList,
      completedList,
    };
    // Include allPlanRows in summary deps
  }, [
    groupedStops,
    allPlanRows,
    getEffectiveStatus,
    podByOrderKey,
    taxInvoiceMap,
    podRecords,
    selectedDate,
    canViewAllDrivers,
    matchesCurrentDriver,
    adminDriverFilter,
  ]);

  const handleCopyDaySummaryForLine = async () => {
    const activeDriverTitle = canViewAllDrivers
      ? adminDriverFilter === '__all__'
        ? 'ทุกสายรถ'
        : adminDriverFilter
      : `${currentUser.name}${driverIdentity.primaryPlate ? ` (${driverIdentity.primaryPlate})` : ''}`;

    const lines = [
      `สรุปงานจัดส่งออนไลน์ วันที่ ${formatThaiShortDate(selectedDate)}`,
      `พนักงานขับรถ: ${activeDriverTitle}`,
      `────────────────────`,
      `ทั้งหมด: ${summary.totalStops} จุด (${summary.totalPacks.toLocaleString()} แพค)`,
      `ส่งสำเร็จ: ${summary.completed} จุด (${summary.completedPacks.toLocaleString()} แพค) · ${summary.progressPct}%`,
      `คงเหลือรอส่ง: ${summary.pending} จุด (${summary.pendingPacks.toLocaleString()} แพค)`,
      `เลื่อนส่ง / ยกเลิก: ${summary.issues} จุด (เลื่อน ${summary.deferred} / ยกเลิก ${summary.cancelled})`,
    ];

    if (summary.waterTotals.ml350.total + summary.waterTotals.ml600.total + summary.waterTotals.ml1500.total > 0) {
      lines.push(
        `────────────────────`,
        `ยอดแพคที่ส่งแล้วตามขนาด:`,
        ...(summary.waterTotals.ml350.total > 0
          ? [`• 350 มล.: ${summary.waterTotals.ml350.done}/${summary.waterTotals.ml350.total} แพค`]
          : []),
        ...(summary.waterTotals.ml600.total > 0
          ? [`• 600 มล.: ${summary.waterTotals.ml600.done}/${summary.waterTotals.ml600.total} แพค`]
          : []),
        ...(summary.waterTotals.ml1500.total > 0
          ? [`• 1,500 มล.: ${summary.waterTotals.ml1500.done}/${summary.waterTotals.ml1500.total} แพค`]
          : [])
      );
    }

    if (summary.issueList.length > 0) {
      lines.push(`────────────────────`, `รายการเลื่อนส่ง / ยกเลิก:`);
      summary.issueList.forEach(({ order, pod, status }, i) => {
        const label = pod?.statusLabel || (status === 'cancelled' ? 'ยกเลิก' : 'เลื่อนส่ง');
        lines.push(
          `${i + 1}. ${order.orderNumber} (${order.recipientName}) — ${label}${
            pod?.driverNote ? `: ${pod.driverNote}` : ''
          }`
        );
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedFlag('summary');
      setTimeout(() => setCopiedFlag(null), 2200);
      onShowToast?.('success', 'คัดลอกสรุปส่ง LINE แล้ว', 'นำไปวางส่งในกลุ่ม LINE ได้ทันที');
    } catch {
      onShowToast?.('error', 'ไม่สามารถคัดลอกข้อความได้');
    }
  };

  const handleCopySinglePodForLine = async (
    ord: OnlineGroupedOrder,
    pod?: OnlineDeliveryPodRecord,
    fallbackLabel = 'จัดส่งสำเร็จ'
  ) => {
    const lines = [
      `[${pod?.statusLabel || fallbackLabel}] ออเดอร์ ${ord.orderNumber}`,
      `ลูกค้า: ${ord.recipientName}${ord.postalCode && ord.postalCode !== 'MASKED' ? ` (${ord.postalCode})` : ''}`,
      `สินค้า: ${ord.totalPacks} แพค`,
      pod?.deliveredTimeDisplay ? `เวลา: ${pod.deliveredDateDisplay} ${pod.deliveredTimeDisplay}` : '',
      pod?.driverNote ? `หมายเหตุ: ${pod.driverNote}` : '',
      pod?.photoReceiptUrl ? `1. รูปใบส่งของ: ${pod.photoReceiptUrl}` : '',
      pod?.photoProductUrl ? `2. รูปสินค้า: ${pod.photoProductUrl}` : '',
      pod?.photoLocationUrl ? `3. รูปสถานที่: ${pod.photoLocationUrl}` : '',
    ].filter(Boolean);

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedFlag(ord.orderNumber);
      setTimeout(() => setCopiedFlag(null), 2000);
      onShowToast?.('success', 'คัดลอกรายงานจุดส่งแล้ว');
    } catch {
      onShowToast?.('error', 'คัดลอกข้อความไม่สำเร็จ');
    }
  };

  const waterSizeRows = [
    { key: 'ml350', label: 'น้ำดื่ม 350 มล.', ...summary.waterTotals.ml350 },
    { key: 'ml600', label: 'น้ำดื่ม 600 มล.', ...summary.waterTotals.ml600 },
    { key: 'ml1500', label: 'น้ำดื่ม 1,500 มล.', ...summary.waterTotals.ml1500 },
  ].filter((r) => r.total > 0);

  return (
    <div id="driver-delivery-summary-root" className="w-full space-y-4 pb-10">
      {/* Top Operational Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl page-header-icon flex items-center justify-center shadow-sm shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight truncate">
                สรุปผลการจัดส่ง
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {canViewAllDrivers
                  ? `ผู้ตรวจสอบ: ${currentUser.name}`
                  : `${currentUser.name}${
                      driverIdentity.primaryPlate ? ` · ทะเบียน ${driverIdentity.primaryPlate}` : ''
                    }`}
              </p>
              {lastRefreshedAt && (
                <p className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                  อัปเดตล่าสุด {lastRefreshedAt}
                  {canViewAllDrivers ? ' · เลือกดูสรุปรายสายรถได้' : ''}
                </p>
              )}
              {!isFullHistoryLoaded && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span>แสดงข้อมูล 14 วันล่าสุด (โหมดประหยัดโควต้า)</span>
                  <button
                    type="button"
                    onClick={() => void loadData(false, true)}
                    disabled={isLoading}
                    className="inline-flex items-center gap-1 rounded-md bg-[#1D5297] hover:bg-[#12376A] disabled:opacity-50 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors cursor-pointer"
                  >
                    <Clock className="w-3 h-3" />
                    <span>{isLoading ? 'กำลังโหลด...' : 'โหลดประวัติทั้งหมด'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyDaySummaryForLine}
              disabled={groupedStops.length === 0}
              className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.98] disabled:opacity-50 text-slate-700 text-xs font-bold sm:font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer"
            >
              {copiedFlag === 'summary' ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-600" />
              ) : (
                <Share2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500" />
              )}
              <span>{copiedFlag === 'summary' ? 'คัดลอกแล้ว' : 'สรุปส่ง LINE'}</span>
            </button>

            {onNavigateToDriverJobs && (
              <button
                type="button"
                onClick={onNavigateToDriverJobs}
                className="hidden lg:inline-flex h-10 items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ClipboardCheck className="w-3.5 h-3.5 text-blue-600" />
                <span>งานของฉัน</span>
              </button>
            )}

            {canOpenOnlineDelivery && onNavigateToOnlineDelivery && (
              <button
                type="button"
                onClick={onNavigateToOnlineDelivery}
                className="hidden sm:inline-flex h-10 items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Package className="w-3.5 h-3.5 text-blue-600" />
                <span>ข้อมูลการจัดส่ง</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => loadData(false)}
              disabled={isLoading}
              className="h-11 sm:h-10 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white text-xs font-bold whitespace-nowrap shrink-0 shadow-sm shadow-blue-600/20 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>รีเฟรช</span>
            </button>
          </div>
        </div>

        {/* Date Selector & Admin Driver Switcher */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative inline-flex items-center flex-1 sm:flex-initial">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="เลือกวันที่สรุปผลการจัดส่ง"
                className="w-full sm:w-auto h-11 sm:h-10 pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </label>

            {availablePlanDates.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                {availablePlanDates.map((d) => {
                  const active = d.date === selectedDate;
                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => setSelectedDate(d.date)}
                      className={`h-10 sm:h-9 px-3 rounded-xl text-xs font-bold whitespace-nowrap transition-colors active:scale-[0.97] cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {formatThaiShortDate(d.date)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {canViewAllDrivers && (
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-500 whitespace-nowrap flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                สายรถ:
              </span>
              <select
                value={adminDriverFilter}
                onChange={(e) => setAdminDriverFilter(e.target.value)}
                aria-label="เลือกดูสรุปผลของคนขับ"
                className="h-11 sm:h-10 flex-1 sm:w-60 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="__all__">
                  ทุกสายรถ ({dateDriverOptions.reduce((s, d) => s + d.stopCount, 0)} จุด)
                </option>
                {dateDriverOptions.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} ({d.stopCount} จุด)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-start gap-3 text-sm text-rose-800">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="font-bold">ไม่สามารถโหลดข้อมูลสรุปได้</p>
            <p className="text-xs text-rose-700 mt-0.5">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => loadData(false)}
            className="h-9 px-3 rounded-xl bg-white border border-rose-200 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            ลองใหม่
          </button>
        </div>
      )}

      {/* Main Summary Card (Moved from DriverOnlineDeliveryView) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold text-slate-900">
              ภาพรวมวันที่ {formatThaiShortDate(selectedDate)}
            </span>
            <span className="text-xs text-slate-500">
              ทั้งหมด {summary.totalStops} จุด · {summary.totalPacks.toLocaleString()} แพค
            </span>
          </div>
          <span className="text-sm font-extrabold text-blue-700">
            ส่งแล้ว {summary.completed}/{summary.totalStops} จุด ({summary.progressPct}%)
          </span>
        </div>

        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${summary.progressPct}%` }}
          />
        </div>

        {/* 4 Summary KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 pt-1 tabular-nums">
          <div className="rounded-xl bg-slate-50 border border-slate-200/70 px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-500">รอจัดส่ง</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-0.5">{summary.pending}</p>
            <p className="text-[11px] text-slate-500 mt-1">
              คงเหลือ {summary.pendingPacks.toLocaleString()} แพค
            </p>
          </div>

          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 px-3.5 py-3">
            <p className="text-[11px] font-medium text-emerald-700">จัดส่งสำเร็จ</p>
            <p className="text-2xl font-extrabold text-emerald-700 mt-0.5">{summary.completed}</p>
            <p className="text-[11px] text-emerald-700/80 mt-1">
              สำเร็จ {summary.progressPct}% ของแผน
            </p>
          </div>

          <div className="rounded-xl bg-amber-50/70 border border-amber-200/70 px-3.5 py-3">
            <p className="text-[11px] font-medium text-amber-700">เลื่อนส่ง / ยกเลิก</p>
            <p className="text-2xl font-extrabold text-amber-700 mt-0.5">{summary.issues}</p>
            <p className="text-[11px] text-amber-700/80 mt-1">
              เลื่อน {summary.deferred} · ยกเลิก {summary.cancelled}
            </p>
          </div>

          <div className="rounded-xl bg-blue-50/70 border border-blue-200/70 px-3.5 py-3">
            <p className="text-[11px] font-medium text-blue-700">แพคที่ส่งแล้ว</p>
            <p className="text-2xl font-extrabold text-blue-700 mt-0.5">
              {summary.completedPacks.toLocaleString()}
              <span className="text-xs font-semibold text-blue-500">
                /{summary.totalPacks.toLocaleString()}
              </span>
            </p>
            <p className="text-[11px] text-blue-700/80 mt-1">
              ซิงก์ข้อมูลส่ง {summary.syncedCompletedJobsCount} จุด
            </p>
          </div>
        </div>
      </div>

      {/* Empty State */}
      {!isLoading && groupedStops.length === 0 && summary.totalStops === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 sm:p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <Truck className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              ยังไม่มีข้อมูลจัดส่งสำหรับวันที่ {formatThaiShortDate(selectedDate)}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              {!canViewAllDrivers
                ? `ระบบจะสรุปเฉพาะงานจัดส่งที่มอบหมายให้ "${currentUser.name}"${
                    driverIdentity.primaryPlate ? ` หรือทะเบียน "${driverIdentity.primaryPlate}"` : ''
                  }`
                : 'เลือกวันที่ที่มีการบันทึกแผนจัดส่งออนไลน์ หรือกดรีเฟรชเพื่อดึงข้อมูลล่าสุด'}
            </p>
          </div>
          {!sheetsConnected && (
            <p className="text-xs text-amber-700 font-medium">
              สถานะ: ยังไม่ได้เชื่อมต่อ Google Sheets
            </p>
          )}
        </div>
      ) : (
        /* Detailed Breakdown Grid — 1 col mobile, 2 cols desktop */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {/* Left Column: Water Size & Platform / Tax Breakdown */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-5">
            {/* Water Pack Sizes */}
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">
                  ยอดแพคตามขนาดน้ำดื่ม
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  ส่งแล้ว {summary.completedPacks.toLocaleString()}/{summary.totalPacks.toLocaleString()} แพค
                </span>
              </div>

              {waterSizeRows.length > 0 ? (
                <div className="space-y-3 tabular-nums">
                  {waterSizeRows.map((row) => {
                    const pct = row.total > 0 ? Math.round((row.done / row.total) * 100) : 0;
                    const remain = Math.max(0, row.total - row.done);
                    return (
                      <div key={row.key} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-bold text-slate-800">{row.label}</span>
                          <span className="text-slate-600">
                            ส่งแล้ว <strong className="text-slate-900">{row.done.toLocaleString()}</strong> / {row.total.toLocaleString()} แพค
                            <span className="text-slate-400"> · เหลือ {remain.toLocaleString()}</span>
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">ไม่มีรายการน้ำดื่มแบบแพคในวันที่เลือก</p>
              )}
            </div>

            {/* Platform & Tax Invoice Summary */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <h2 className="text-sm font-extrabold text-slate-900">
                สรุปตามช่องทางและเอกสาร
              </h2>

              <div className="divide-y divide-slate-100 text-xs tabular-nums">
                {summary.platforms.map((plat) => (
                  <div
                    key={plat.name}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <span className="font-semibold text-slate-800">{plat.name}</span>
                    <span className="text-slate-600">
                      ส่งแล้ว <strong className="text-emerald-700">{plat.done}</strong>/{plat.total} จุด · {plat.packs.toLocaleString()} แพค
                    </span>
                  </div>
                ))}

                <div className="py-2 flex items-center justify-between gap-2 pointer-events-none select-none">
                  <span className="font-semibold text-amber-800 inline-flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ลูกค้าขอใบกำกับภาษี
                  </span>
                  <span className="text-slate-700 font-semibold">
                    ส่งแล้ว {summary.taxInvoiceCompleted}/{summary.taxInvoiceTotal} จุด
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Issues & Completed History */}
          <div className="space-y-4">
            {/* Deferred / Cancelled Stops */}
            {summary.issueList.length > 0 && (
              <div className="bg-white rounded-2xl border border-amber-200/80 shadow-xs p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-amber-900">
                    รายการเลื่อนส่ง / ยกเลิก ({summary.issueList.length})
                  </h2>
                  <span className="text-xs text-amber-700">ต้องติดตามต่อ</span>
                </div>

                <div className="divide-y divide-amber-100">
                  {summary.issueList.map(({ order, pod, status }) => {
                    const isCancelled = status === 'cancelled';
                    return (
                      <div key={order.orderGroupKey} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {order.recipientName || 'ไม่ระบุชื่อผู้รับ'}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono truncate">
                              {order.orderNumber} · {order.totalPacks} แพค
                            </p>
                          </div>
                          <span
                            className={`text-xs font-bold whitespace-nowrap inline-flex items-center gap-1 ${
                              isCancelled ? 'text-rose-700' : 'text-amber-700'
                            }`}
                          >
                            {isCancelled ? (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                            )}
                            {pod?.statusLabel || (isCancelled ? 'ยกเลิก' : 'เลื่อนส่ง')}
                          </span>
                        </div>
                        {pod?.driverNote && (
                          <p className="text-xs text-slate-600">หมายเหตุ: {pod.driverNote}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Completed Deliveries Log */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">
                  จุดที่จัดส่งสำเร็จแล้ว ({summary.completedList.length})
                </h2>
                <span className="text-xs text-slate-500">ล่าสุดอยู่ด้านบน</span>
              </div>

              {summary.completedList.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  ยังไม่มีจุดที่บันทึกจัดส่งสำเร็จในวันที่เลือก
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto pr-1">
                  {summary.completedList.map(({ order, pod }) => {
                    const photos = [
                      { label: 'สินค้า', url: pod?.photoProductUrl || '' },
                      { label: 'ใบส่งของ', url: pod?.photoReceiptUrl || '' },
                      { label: 'หน้างาน', url: pod?.photoLocationUrl || '' },
                    ].filter((p) => Boolean(p.url));

                    return (
                      <div key={order.orderGroupKey} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="font-bold text-slate-900 truncate">
                                {order.recipientName || 'ไม่ระบุชื่อผู้รับ'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                              <span className="font-mono text-blue-700 font-semibold">
                                {order.orderNumber}
                              </span>
                              <span> · {order.totalPacks} แพค</span>
                              {pod?.deliveredTimeDisplay && (
                                <span> · เวลา {pod.deliveredTimeDisplay}</span>
                              )}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleCopySinglePodForLine(order, pod)}
                            className="h-7 px-2 rounded-lg text-[11px] font-bold text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors cursor-pointer"
                          >
                            {copiedFlag === order.orderNumber ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span>คัดลอกแล้ว</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>ส่ง LINE</span>
                              </>
                            )}
                          </button>
                        </div>

                        {photos.length > 0 && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            {photos.map((ph) => (
                              <button
                                key={ph.label}
                                type="button"
                                onClick={() => setLightboxUrl(resolvePreviewImageSrc(ph.url))}
                                className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0 cursor-pointer"
                              >
                                <img
                                  src={resolvePreviewImageSrc(ph.url)}
                                  alt={ph.label}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                />
                              </button>
                            ))}
                            {pod?.syncedCompletedJobs && (
                              <span className="text-[11px] font-medium text-emerald-700 ml-1">
                                ซิงก์ข้อมูลจัดส่งแล้ว
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="ปิดภาพขยาย"
            className="fixed top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="หลักฐานการจัดส่ง"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
