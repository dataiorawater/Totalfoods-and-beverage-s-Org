import React, { useMemo, useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  ExternalLink,
  GitBranch,
  GripVertical,
  Inbox,
  Layers,
  List,
  Loader2,
  Lock,
  MapPin,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Truck,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  SalesPendingDragSidebar,
  SalesStagingDragPayload,
} from './SalesPendingDragSidebar';
import { FleetVehicle } from '../types';
import {
  DEFAULT_VEHICLE_MAX_PACKS,
  DEFAULT_VEHICLE_MAX_STOPS,
  OnlineGroupedOrder,
  PlannedTruckTrip,
  SALES_DELIVERY_ROUNDS,
  SALES_NORMAL_ROUND_BUCKET,
  SALES_STAGING_ROUND_BUCKETS,
  SALES_TRUCK_SPLIT_THRESHOLD_PACKS,
  SalesDeliveryRoundName,
  SalesStagingRoundBucket,
  SlaPriorityLevel,
  buildSalesRoundSlotGroups,
  compareZoneNumberFirst,
  extractSalesPreferredTimeSlot,
  isPiggybackSalesRow,
  parseMultiDropMeta,
  suggestSalesRoundForOrder,
} from '../utils/onlineOrderCsv';
import { compactThaiAddress } from '../services/onlineDispatchPrint';

export interface BigSellerUploadSummary {
  fileName: string;
  formatLabel: string;
  addedCount: number;
  updatedUnmaskedCount: number;
  autoCarriedFromPriorCount: number;
  skippedDuplicateCount: number;
  skippedAlreadyCompletedCount: number;
  skippedMaskedCount: number;
  skippedNonWaterCount: number;
  syncedToSheets: boolean;
}

export interface PriorDayUnassignedEntry {
  order: OnlineGroupedOrder;
  planDate: string;
}

interface UnassignedStagingQueueViewProps {
  selectedPlanDate: string;
  formatThaiShortDate: (isoDate: string) => string;
  unassignedOrders: OnlineGroupedOrder[];
  totalUnassignedCount: number;
  priorDayUnassignedEntries: PriorDayUnassignedEntry[];
  plannedTrips: PlannedTruckTrip[];
  fleetVehicles: FleetVehicle[];
  todayUnavailableVehicleIds: string[];
  availableRouteOptions: string[];
  getZoneForPostal: (postalCode: string) => string;
  isMatching: boolean;
  canUseSheets: boolean;
  lastUploadSummary: BigSellerUploadSummary | null;
  onDismissUploadSummary: () => void;
  onTriggerBigSellerUpload: () => void;
  onSwitchToTruckTab: () => void;
  onSwitchToHeldExcludedTab: () => void;
  onMatchOrdersToTrucks: (
    orders: OnlineGroupedOrder[],
    options?: { overrideTargetRoute?: string; overrideVehicleId?: string; label?: string }
  ) => Promise<void>;
  onPullPriorDayUnassigned: (
    entries: PriorDayUnassignedEntry[],
    mode: 'to_staging' | 'match_trucks'
  ) => Promise<void>;
  resolveProductDisplay: (ord: OnlineGroupedOrder) => { inlineLabel: string; tooltip: string };
  renderOrderTaxBadge: (ord: OnlineGroupedOrder) => React.ReactNode;
  planMode?: 'online' | 'sales';
  onTransferOrderToPiggyback?: (order: OnlineGroupedOrder) => Promise<void>;
  isTransferringOrderKey?: string | null;
  onOpenOrderDetail?: (order: OnlineGroupedOrder) => void;
  onSwitchSalesOrderRound?: (
    order: OnlineGroupedOrder,
    targetRound: SalesDeliveryRoundName
  ) => Promise<void> | void;
  onBatchUpdateSalesOrderBuckets?: (
    updates: Array<{ order: OnlineGroupedOrder; targetBucket: SalesStagingRoundBucket }>,
    toastInfo?: { title: string; message: string }
  ) => Promise<void> | void;
  onSplitSalesOrder?: (order: OnlineGroupedOrder) => void;
}

interface StagingZoneGroup {
  zoneName: string;
  isUnmappedPostal: boolean;
  postalCodes: string[];
  districts: string[];
  orders: OnlineGroupedOrder[];
  totalPacks: number;
  overdueCount: number;
  nearOverdueCriticalCount: number;
  criticalCount: number;
  dueSoonCount: number;
  maxBusinessDaysElapsed: number;
  deferredCarryoverCount: number;
  repeatedDeferCount: number;
  maxDeferRound: number;
  availableTruckCount: number;
  existingAssignedStops: number;
  existingAssignedPacks: number;
  zoneCapacityStops: number;
  zoneCapacityPacks: number;
  assignedTruckLabels: string[];
  regularAvailableVehicles: FleetVehicle[];
  regularUnavailableVehicles: FleetVehicle[];
  defaultVehicleId: string;
}

function getSlaTextClasses(priority: SlaPriorityLevel): string {
  switch (priority) {
    case 'critical':
      return 'text-[#DC2626] font-bold';
    case 'due_soon':
      return 'text-[#D97706] font-bold';
    case 'normal':
      return 'text-[#16A34A] font-semibold';
    default:
      return 'text-slate-400 font-medium';
  }
}

function normalizeZoneKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export const UnassignedStagingQueueView: React.FC<UnassignedStagingQueueViewProps> = ({
  selectedPlanDate,
  formatThaiShortDate,
  unassignedOrders,
  totalUnassignedCount,
  priorDayUnassignedEntries,
  plannedTrips,
  fleetVehicles,
  todayUnavailableVehicleIds,
  availableRouteOptions,
  getZoneForPostal,
  isMatching,
  canUseSheets,
  lastUploadSummary,
  onDismissUploadSummary,
  onTriggerBigSellerUpload,
  onSwitchToTruckTab,
  onSwitchToHeldExcludedTab,
  onMatchOrdersToTrucks,
  onPullPriorDayUnassigned,
  resolveProductDisplay,
  renderOrderTaxBadge,
  planMode = 'online',
  onTransferOrderToPiggyback,
  isTransferringOrderKey = null,
  onOpenOrderDetail,
  onSwitchSalesOrderRound,
  onBatchUpdateSalesOrderBuckets,
  onSplitSalesOrder,
}) => {
  const isSalesPlanMode = planMode === 'sales';
  const [displayLayout, setDisplayLayout] = useState<'zone' | 'flat'>(() =>
    planMode === 'sales' ? 'flat' : 'zone'
  );
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [selectedOrderKeys, setSelectedOrderKeys] = useState<Set<string>>(() => new Set());
  const [zoneVehicleOverrides, setZoneVehicleOverrides] = useState<Record<string, string>>({});
  const [bulkVehicleOverride, setBulkVehicleOverride] = useState<string | null>(null);
  const [expandedZones, setExpandedZones] = useState<Record<string, boolean>>({});
  const [salesBulkRound, setSalesBulkRound] = useState<SalesDeliveryRoundName>(
    SALES_DELIVERY_ROUNDS[0]
  );
  const [salesBucketFilter, setSalesBucketFilter] = useState<'ALL' | SalesStagingRoundBucket>('ALL');
  const [salesOrderRoundOverrides, setSalesOrderRoundOverrides] = useState<
    Record<string, SalesDeliveryRoundName>
  >({});
  const [salesOrderVehicleOverrides, setSalesOrderVehicleOverrides] = useState<
    Record<string, string>
  >({});
  // Toggleable Right-Side Pending Round Cards Rail (Sales Delivery Plan -> รอจัดแผน)
  const [isRightRailOpen, setIsRightRailOpen] = useState<boolean>(() => {
    if (planMode !== 'sales') return false;
    try {
      return localStorage.getItem('sales_plan_right_rail_open_v1') === '1';
    } catch {
      return false;
    }
  });
  const [activeDragItem, setActiveDragItem] = useState<SalesStagingDragPayload | null>(null);
  const [dragOverTargetKey, setDragOverTargetKey] = useState<string | null>(null);
  const [isSidebarReturnHover, setIsSidebarReturnHover] = useState<boolean>(false);

  const toggleRightRail = (nextOpen?: boolean) => {
    setIsRightRailOpen((prev) => {
      const resolved = typeof nextOpen === 'boolean' ? nextOpen : !prev;
      try {
        localStorage.setItem('sales_plan_right_rail_open_v1', resolved ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      if (resolved) {
        setSalesBucketFilter((cur) => (cur === SALES_NORMAL_ROUND_BUCKET ? 'ALL' : cur));
      }
      return resolved;
    });
  };

  // Prune selection when orders are matched/removed
  useEffect(() => {
    const validKeys = new Set(unassignedOrders.map((o) => o.orderGroupKey));
    setSelectedOrderKeys((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((k) => {
        if (validKeys.has(k)) next.add(k);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [unassignedOrders]);

  useEffect(() => {
    if (selectedOrderKeys.size === 0 && bulkVehicleOverride !== null) {
      setBulkVehicleOverride(null);
    }
  }, [selectedOrderKeys.size, bulkVehicleOverride]);

  const unavailableSet = useMemo(
    () => new Set(todayUnavailableVehicleIds),
    [todayUnavailableVehicleIds]
  );

  const availableTodayVehicles = useMemo(
    () => fleetVehicles.filter((v) => v.status === 'active' && !unavailableSet.has(v.id)),
    [fleetVehicles, unavailableSet]
  );

  const unavailableOrInactiveVehicles = useMemo(
    () => fleetVehicles.filter((v) => v.status !== 'active' || unavailableSet.has(v.id)),
    [fleetVehicles, unavailableSet]
  );

  const fleetVehicleById = useMemo(() => {
    const map = new Map<string, FleetVehicle>();
    for (const v of fleetVehicles) {
      map.set(v.id, v);
    }
    return map;
  }, [fleetVehicles]);

  // Live assigned stop/pack load already scheduled onto each vehicle today
  const vehicleLoadMap = useMemo(() => {
    const map = new Map<string, { stops: number; packs: number; tripCount: number }>();
    for (const t of plannedTrips) {
      if (!t.vehicleId) continue;
      const prev = map.get(t.vehicleId) || { stops: 0, packs: 0, tripCount: 0 };
      map.set(t.vehicleId, {
        stops: prev.stops + t.stopCount,
        packs: prev.packs + t.totalPacks,
        tripCount: prev.tripCount + 1,
      });
    }
    return map;
  }, [plannedTrips]);

  // Build zone-grouped staging queues with today's truck capacity preview & SLA urgency
  const zoneGroups: StagingZoneGroup[] = useMemo(() => {
    const map = new Map<string, OnlineGroupedOrder[]>();
    for (const ord of unassignedOrders) {
      const zone = getZoneForPostal(ord.postalCode);
      const list = map.get(zone) || [];
      list.push(ord);
      map.set(zone, list);
    }

    const matchesZone = (v: FleetVehicle, postalSet: Set<string>, normZone: string) => {
      const hasPostal = (v.assignedPostalCodes || []).some((z) => postalSet.has(z));
      const hasRoute = (v.assignedRoutes || []).some((rt) => {
        const normRt = normalizeZoneKey(rt);
        return normRt === normZone || normRt.includes(normZone) || normZone.includes(normRt);
      });
      return { matches: hasPostal || hasRoute, hasPostal, hasRoute };
    };

    const groups: StagingZoneGroup[] = Array.from(map.entries()).map(([zoneName, orders]) => {
      const normZone = normalizeZoneKey(zoneName);
      const postalSet = new Set<string>();
      const districtSet = new Set<string>();
      let totalPacks = 0;
      let overdueCount = 0;
      let nearOverdueCriticalCount = 0;
      let criticalCount = 0;
      let dueSoonCount = 0;
      let maxBusinessDaysElapsed = 0;
      let deferredCarryoverCount = 0;
      let repeatedDeferCount = 0;
      let maxDeferRound = 0;

      for (const ord of orders) {
        if (ord.postalCode && ord.postalCode !== 'MASKED') postalSet.add(ord.postalCode);
        if (ord.city && !/^\*+$/.test(ord.city)) {
          const clean = ord.city.split('/')[0].trim();
          if (clean) districtSet.add(clean);
        }
        totalPacks += ord.totalPacks;
        if (
          typeof ord.sla.businessDaysElapsed === 'number' &&
          ord.sla.businessDaysElapsed > maxBusinessDaysElapsed
        ) {
          maxBusinessDaysElapsed = ord.sla.businessDaysElapsed;
        }
        if (ord.carryoverMeta.isCarryover) {
          deferredCarryoverCount++;
          const r = Math.max(1, ord.carryoverMeta.round);
          if (r > maxDeferRound) maxDeferRound = r;
          if (ord.carryoverMeta.isRepeated || r >= 2) {
            repeatedDeferCount++;
          }
        }
        if (ord.sla.isOverdue) {
          overdueCount++;
          criticalCount++;
        } else if (ord.sla.priority === 'critical') {
          nearOverdueCriticalCount++;
          criticalCount++;
        } else if (ord.sla.priority === 'due_soon') {
          dueSoonCount++;
        }
      }

      // Prioritize repeated/deferred carryover orders & overdue SLA orders at the top of each zone
      const sortedOrders = [...orders].sort((a, b) => {
        const aRound = a.carryoverMeta.isCarryover ? Math.max(1, a.carryoverMeta.round) : 0;
        const bRound = b.carryoverMeta.isCarryover ? Math.max(1, b.carryoverMeta.round) : 0;
        if (aRound !== bRound) return bRound - aRound;
        if (a.sla.isOverdue !== b.sla.isOverdue) return a.sla.isOverdue ? -1 : 1;
        if (a.sla.priorityRank !== b.sla.priorityRank) {
          return a.sla.priorityRank - b.sla.priorityRank;
        }
        const aDays = a.sla.businessDaysElapsed ?? -1;
        const bDays = b.sla.businessDaysElapsed ?? -1;
        if (aDays !== bDays) return bDays - aDays;
        return a.orderNumber.localeCompare(b.orderNumber);
      });

      const postalCodes = Array.from(postalSet).sort();

      // Match available regular vehicles for this zone or its postal codes (prioritize dedicated postal & primary trucks)
      const regularAvailableEntries = availableTodayVehicles
        .map((v) => ({ v, ...matchesZone(v, postalSet, normZone) }))
        .filter((x) => x.matches);

      regularAvailableEntries.sort((a, b) => {
        // 1. Dedicated postal code match first
        if (a.hasPostal !== b.hasPostal) return a.hasPostal ? -1 : 1;
        // 2. Primary route vehicle before backup
        const aIsBackup = a.v.routeRole === 'backup' ? 1 : 0;
        const bIsBackup = b.v.routeRole === 'backup' ? 1 : 0;
        if (aIsBackup !== bIsBackup) return aIsBackup - bIsBackup;
        // 3. Fewer stops already assigned today
        const aLoad = vehicleLoadMap.get(a.v.id)?.stops || 0;
        const bLoad = vehicleLoadMap.get(b.v.id)?.stops || 0;
        if (aLoad !== bLoad) return aLoad - bLoad;
        return a.v.plateNumber.localeCompare(b.v.plateNumber, 'th');
      });

      const regularAvailableVehicles = regularAvailableEntries.map((x) => x.v);

      const regularUnavailableVehicles = unavailableOrInactiveVehicles
        .filter((v) => matchesZone(v, postalSet, normZone).matches)
        .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));

      // Count already-assigned stops/packs in plannedTrips for this zone
      const matchingTrips = plannedTrips.filter((t) => {
        const normBase = normalizeZoneKey(t.baseZone);
        return normBase === normZone || normalizeZoneKey(t.tripId).startsWith(normZone);
      });

      const existingAssignedStops = matchingTrips.reduce((s, t) => s + t.stopCount, 0);
      const existingAssignedPacks = matchingTrips.reduce((s, t) => s + t.totalPacks, 0);

      const zoneCapacityStops =
        regularAvailableVehicles.length > 0
          ? regularAvailableVehicles.reduce(
              (s, v) => s + (v.maxStopsPerDay ?? DEFAULT_VEHICLE_MAX_STOPS),
              0
            )
          : matchingTrips.length > 0
          ? matchingTrips.reduce((s, t) => s + t.maxStops, 0)
          : DEFAULT_VEHICLE_MAX_STOPS;

      const zoneCapacityPacks =
        regularAvailableVehicles.length > 0
          ? regularAvailableVehicles.reduce(
              (s, v) => s + (v.maxPacksPerDay ?? DEFAULT_VEHICLE_MAX_PACKS),
              0
            )
          : matchingTrips.length > 0
          ? matchingTrips.reduce((s, t) => s + t.maxPacks, 0)
          : DEFAULT_VEHICLE_MAX_PACKS;

      const assignedTruckLabels = regularAvailableVehicles.map(
        (v) => `${v.plateNumber}${v.driverName ? ` (${v.driverName})` : ''}`
      );

      const defaultVehicleId = regularAvailableVehicles[0]?.id || '';

      return {
        zoneName,
        isUnmappedPostal: zoneName.startsWith('สายรหัส '),
        postalCodes,
        districts: Array.from(districtSet),
        orders: sortedOrders,
        totalPacks,
        overdueCount,
        nearOverdueCriticalCount,
        criticalCount,
        dueSoonCount,
        maxBusinessDaysElapsed,
        deferredCarryoverCount,
        repeatedDeferCount,
        maxDeferRound,
        availableTruckCount: regularAvailableVehicles.length,
        existingAssignedStops,
        existingAssignedPacks,
        zoneCapacityStops,
        zoneCapacityPacks,
        assignedTruckLabels,
        regularAvailableVehicles,
        regularUnavailableVehicles,
        defaultVehicleId,
      };
    });

    groups.sort((a, b) => {
      if (a.isUnmappedPostal !== b.isUnmappedPostal) return a.isUnmappedPostal ? 1 : -1;
      return compareZoneNumberFirst(a.zoneName, b.zoneName);
    });

    return groups;
  }, [
    unassignedOrders,
    getZoneForPostal,
    availableTodayVehicles,
    unavailableOrInactiveVehicles,
    plannedTrips,
    vehicleLoadMap,
  ]);

  const visibleZoneGroups = useMemo(() => {
    if (zoneFilter === 'ALL') return zoneGroups;
    return zoneGroups.filter((g) => g.zoneName === zoneFilter);
  }, [zoneGroups, zoneFilter]);

  const visibleOrders = useMemo(
    () => visibleZoneGroups.flatMap((g) => g.orders),
    [visibleZoneGroups]
  );

  const totalVisiblePacks = useMemo(
    () => visibleOrders.reduce((s, o) => s + o.totalPacks, 0),
    [visibleOrders]
  );

  const totalVisibleUrgentCount = useMemo(
    () => visibleZoneGroups.reduce((s, g) => s + g.criticalCount, 0),
    [visibleZoneGroups]
  );

  const totalVisibleDeferredCount = useMemo(
    () => visibleZoneGroups.reduce((s, g) => s + g.deferredCarryoverCount, 0),
    [visibleZoneGroups]
  );

  const selectedOrders = useMemo(
    () => unassignedOrders.filter((o) => selectedOrderKeys.has(o.orderGroupKey)),
    [unassignedOrders, selectedOrderKeys]
  );

  const selectedTotalPacks = useMemo(
    () => selectedOrders.reduce((s, o) => s + o.totalPacks, 0),
    [selectedOrders]
  );

  const allVisibleSelected =
    visibleOrders.length > 0 && visibleOrders.every((o) => selectedOrderKeys.has(o.orderGroupKey));

  const toggleSelectOrder = (key: string) => {
    setSelectedOrderKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectZone = (orders: OnlineGroupedOrder[]) => {
    const allInZoneSelected = orders.every((o) => selectedOrderKeys.has(o.orderGroupKey));
    setSelectedOrderKeys((prev) => {
      const next = new Set(prev);
      if (allInZoneSelected) {
        orders.forEach((o) => next.delete(o.orderGroupKey));
      } else {
        orders.forEach((o) => next.add(o.orderGroupKey));
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedOrderKeys((prev) => {
        const next = new Set(prev);
        visibleOrders.forEach((o) => next.delete(o.orderGroupKey));
        return next;
      });
    } else {
      setSelectedOrderKeys((prev) => {
        const next = new Set(prev);
        visibleOrders.forEach((o) => next.add(o.orderGroupKey));
        return next;
      });
    }
  };

  // Group prior-day unassigned entries by date for the alert banner
  const priorDaySummary = useMemo(() => {
    if (priorDayUnassignedEntries.length === 0) return null;
    const dates = Array.from(
      new Set<string>(priorDayUnassignedEntries.map((e) => e.planDate))
    ).sort((a, b) => b.localeCompare(a));
    const totalPacks = priorDayUnassignedEntries.reduce((s, e) => s + e.order.totalPacks, 0);
    return {
      count: priorDayUnassignedEntries.length,
      totalPacks,
      dates,
    };
  }, [priorDayUnassignedEntries]);

  // Build vehicle options for the multi-select sticky bar based on selected zones/orders
  const bulkVehicleSelection = useMemo(() => {
    const zoneSet = new Set<string>();
    const normZoneSet = new Set<string>();
    const postalSet = new Set<string>();

    for (const ord of selectedOrders) {
      const z = getZoneForPostal(ord.postalCode);
      zoneSet.add(z);
      normZoneSet.add(normalizeZoneKey(z));
      if (ord.postalCode && ord.postalCode !== 'MASKED') {
        postalSet.add(ord.postalCode);
      }
    }

    const scoreVehicleForSelection = (v: FleetVehicle) => {
      let postalHits = 0;
      for (const p of v.assignedPostalCodes || []) {
        if (postalSet.has(p)) postalHits++;
      }
      let routeHits = 0;
      for (const rt of v.assignedRoutes || []) {
        const normRt = normalizeZoneKey(rt);
        for (const nz of normZoneSet) {
          if (normRt === nz || normRt.includes(nz) || nz.includes(normRt)) {
            routeHits++;
            break;
          }
        }
      }
      return {
        matches: postalHits > 0 || routeHits > 0,
        postalHits,
        routeHits,
      };
    };

    const regularAvailEntries = availableTodayVehicles
      .map((v) => ({ v, ...scoreVehicleForSelection(v) }))
      .filter((x) => x.matches)
      .sort((a, b) => {
        if (a.postalHits !== b.postalHits) return b.postalHits - a.postalHits;
        if (a.routeHits !== b.routeHits) return b.routeHits - a.routeHits;
        const aIsBackup = a.v.routeRole === 'backup' ? 1 : 0;
        const bIsBackup = b.v.routeRole === 'backup' ? 1 : 0;
        if (aIsBackup !== bIsBackup) return aIsBackup - bIsBackup;
        const aLoad = vehicleLoadMap.get(a.v.id)?.stops || 0;
        const bLoad = vehicleLoadMap.get(b.v.id)?.stops || 0;
        if (aLoad !== bLoad) return aLoad - bLoad;
        return a.v.plateNumber.localeCompare(b.v.plateNumber, 'th');
      });

    const regularAvailableVehicles = regularAvailEntries.map((x) => x.v);
    const regularAvailIds = new Set(regularAvailableVehicles.map((v) => v.id));

    const otherAvailableVehicles = availableTodayVehicles
      .filter((v) => !regularAvailIds.has(v.id))
      .sort((a, b) => {
        const aLoad = vehicleLoadMap.get(a.id)?.stops || 0;
        const bLoad = vehicleLoadMap.get(b.id)?.stops || 0;
        if (aLoad !== bLoad) return aLoad - bLoad;
        return a.plateNumber.localeCompare(b.plateNumber, 'th');
      });

    const regularUnavailableVehicles = unavailableOrInactiveVehicles
      .filter((v) => scoreVehicleForSelection(v).matches)
      .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));
    const regularUnavailIds = new Set(regularUnavailableVehicles.map((v) => v.id));

    const otherUnavailableVehicles = unavailableOrInactiveVehicles
      .filter((v) => !regularUnavailIds.has(v.id))
      .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));

    const selectedZoneNames = Array.from(zoneSet);
    const singleZoneName = selectedZoneNames.length === 1 ? selectedZoneNames[0] : null;
    const defaultVehicleId =
      singleZoneName && zoneVehicleOverrides[singleZoneName] !== undefined
        ? zoneVehicleOverrides[singleZoneName]
        : singleZoneName && regularAvailableVehicles.length > 0
        ? regularAvailableVehicles[0].id
        : '__AUTO__';

    return {
      selectedZoneNames,
      regularAvailableVehicles,
      otherAvailableVehicles,
      regularUnavailableVehicles,
      otherUnavailableVehicles,
      defaultVehicleId,
    };
  }, [
    selectedOrders,
    getZoneForPostal,
    availableTodayVehicles,
    unavailableOrInactiveVehicles,
    vehicleLoadMap,
    zoneVehicleOverrides,
  ]);

  const effectiveBulkVehicleValue =
    bulkVehicleOverride !== null
      ? bulkVehicleOverride
      : isSalesPlanMode
      ? '__AUTO__'
      : bulkVehicleSelection.defaultVehicleId;

  const salesRoundSlotGroups = useMemo(() => {
    if (!isSalesPlanMode) return [];
    return buildSalesRoundSlotGroups({
      plannedTrips,
      fleetVehicles,
      unavailableVehicleIds: todayUnavailableVehicleIds,
    });
  }, [isSalesPlanMode, plannedTrips, fleetVehicles, todayUnavailableVehicleIds]);

  const salesRoundSlotGroupMap = useMemo(() => {
    const map = new Map<SalesDeliveryRoundName, (typeof salesRoundSlotGroups)[number]>();
    for (const g of salesRoundSlotGroups) {
      map.set(g.roundName, g);
    }
    return map;
  }, [salesRoundSlotGroups]);

  // Vehicles already occupied (1/1) in each sales round
  const occupiedVehicleIdsByRound = useMemo(() => {
    const map = new Map<SalesDeliveryRoundName, Set<string>>();
    for (const roundName of SALES_DELIVERY_ROUNDS) {
      map.set(roundName, new Set<string>());
    }
    for (const g of salesRoundSlotGroups) {
      const set = map.get(g.roundName)!;
      for (const slot of g.slots) {
        if (!slot.isEmpty && slot.vehicle?.id) {
          set.add(slot.vehicle.id);
        }
      }
    }
    return map;
  }, [salesRoundSlotGroups]);

  const getVacantVehiclesForRound = (roundName: SalesDeliveryRoundName): FleetVehicle[] => {
    const occupied = occupiedVehicleIdsByRound.get(roundName) || new Set<string>();
    return availableTodayVehicles.filter((v) => !occupied.has(v.id));
  };

  // Group waiting sales orders by salesperson's chosen "ช่วงเวลาจัดส่งที่สะดวก"
  const salesWaitingRoundGroups = useMemo(() => {
    if (!isSalesPlanMode) return [];
    const bucketMap = new Map<
      SalesStagingRoundBucket,
      Array<{ ord: OnlineGroupedOrder; timeSlotLabel: string }>
    >();
    for (const b of SALES_STAGING_ROUND_BUCKETS) {
      bucketMap.set(b, []);
    }
    for (const ord of unassignedOrders) {
      const info = extractSalesPreferredTimeSlot(ord);
      bucketMap.get(info.bucket)!.push({ ord, timeSlotLabel: info.timeSlotLabel });
    }
    return SALES_STAGING_ROUND_BUCKETS.map((bucket) => {
      const entries = bucketMap.get(bucket) || [];
      const totalPacks = entries.reduce((s, e) => s + e.ord.totalPacks, 0);
      const isNormalBucket = bucket === SALES_NORMAL_ROUND_BUCKET;
      const slotGroup = !isNormalBucket
        ? salesRoundSlotGroupMap.get(bucket as SalesDeliveryRoundName)
        : undefined;
      return {
        bucket,
        isNormalBucket,
        entries,
        totalPacks,
        dailyVehicleQuota: slotGroup?.dailyVehicleQuota ?? availableTodayVehicles.length,
        occupiedCount: slotGroup?.occupiedCount ?? 0,
        vacantCount: slotGroup?.vacantCount ?? availableTodayVehicles.length,
      };
    });
  }, [isSalesPlanMode, unassignedOrders, salesRoundSlotGroupMap, availableTodayVehicles.length]);

  const normalWaitingEntries = useMemo(
    () =>
      salesWaitingRoundGroups.find((g) => g.bucket === SALES_NORMAL_ROUND_BUCKET)?.entries ?? [],
    [salesWaitingRoundGroups]
  );

  const normalWaitingCount = normalWaitingEntries.length;

  const visibleSalesWaitingRoundGroups = useMemo(() => {
    return salesWaitingRoundGroups.filter((g) => {
      // When the right rail is open, pending-round ("ตามรอบปกติ") orders live in the right sidebar
      // so hide the bottom box to avoid duplicate cards.
      if (g.isNormalBucket && (isRightRailOpen || g.entries.length === 0)) return false;
      if (salesBucketFilter !== 'ALL' && g.bucket !== salesBucketFilter) return false;
      return true;
    });
  }, [salesWaitingRoundGroups, salesBucketFilter, isRightRailOpen]);

  const salesRoundSummary = useMemo(() => {
    return SALES_DELIVERY_ROUNDS.map((roundName) => {
      const slotGroup = salesRoundSlotGroupMap.get(roundName);
      const waitingGroup = salesWaitingRoundGroups.find((g) => g.bucket === roundName);
      return {
        roundName,
        dailyVehicleQuota: slotGroup?.dailyVehicleQuota ?? availableTodayVehicles.length,
        occupiedCount: slotGroup?.occupiedCount ?? 0,
        vacantCount: slotGroup?.vacantCount ?? availableTodayVehicles.length,
        overflowCount: slotGroup?.overflowCount ?? 0,
        stopCount: slotGroup?.totalOrders ?? 0,
        totalPacks: slotGroup?.totalPacks ?? 0,
        waitingCount: waitingGroup?.entries.length ?? 0,
      };
    });
  }, [salesRoundSlotGroupMap, salesWaitingRoundGroups, availableTodayVehicles.length]);

  const clearDragState = () => {
    setActiveDragItem(null);
    setDragOverTargetKey(null);
    setIsSidebarReturnHover(false);
  };

  const parseDragPayload = (e: React.DragEvent): SalesStagingDragPayload | null => {
    if (activeDragItem) return activeDragItem;
    try {
      const raw = e.dataTransfer.getData('application/x-sales-staging-drag');
      if (!raw) return null;
      return JSON.parse(raw) as SalesStagingDragPayload;
    } catch {
      return null;
    }
  };

  const handleStartStagingDrag = (
    e: React.DragEvent,
    payload: SalesStagingDragPayload
  ) => {
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('application/x-sales-staging-drag', JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', payload.orderNumber);
    } catch {
      // Ignore browser dataTransfer restrictions
    }
    setActiveDragItem(payload);
  };

  const applyBucketUpdates = (
    updates: Array<{ order: OnlineGroupedOrder; targetBucket: SalesStagingRoundBucket }>,
    toastInfo?: { title: string; message: string }
  ) => {
    if (updates.length === 0) return;
    setSalesOrderRoundOverrides((prev) => {
      const next = { ...prev };
      for (const u of updates) {
        if (u.targetBucket === SALES_NORMAL_ROUND_BUCKET) {
          delete next[u.order.orderGroupKey];
        } else {
          next[u.order.orderGroupKey] = u.targetBucket as SalesDeliveryRoundName;
        }
      }
      return next;
    });
    setSalesOrderVehicleOverrides((prev) => {
      const next = { ...prev };
      for (const u of updates) {
        delete next[u.order.orderGroupKey];
      }
      return next;
    });

    if (onBatchUpdateSalesOrderBuckets) {
      void onBatchUpdateSalesOrderBuckets(updates, toastInfo);
    } else if (
      onSwitchSalesOrderRound &&
      updates.length === 1 &&
      updates[0].targetBucket !== SALES_NORMAL_ROUND_BUCKET
    ) {
      void onSwitchSalesOrderRound(
        updates[0].order,
        updates[0].targetBucket as SalesDeliveryRoundName
      );
    }
  };

  // 1 & 2. Drop onto a VACANT slot in Round 1–4 -> reserve that round (waiting for vehicle confirmation)
  const handleDropOnVacantRoundSlot = (
    e: React.DragEvent,
    targetRound: SalesDeliveryRoundName
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragPayload(e);
    clearDragState();
    if (!payload || isMatching || isTransferringOrderKey !== null) return;
    if (payload.source === 'round_slot' && payload.sourceRoundName === targetRound) return;

    const draggedOrd = unassignedOrders.find((o) => o.orderGroupKey === payload.orderGroupKey);
    if (!draggedOrd) return;

    applyBucketUpdates(
      [{ order: draggedOrd, targetBucket: targetRound }],
      {
        title:
          payload.source === 'pending_sidebar'
            ? 'จองรอบจัดส่งเรียบร้อย'
            : 'ย้ายรอบจองเรียบร้อย',
        message: `จัด #${draggedOrd.orderNumber} เข้าช่อง ${targetRound} (รอจัดรถ)`,
      }
    );
  };

  // 3. Drop onto an EXISTING booked waiting card in Round 1–4 -> Swap rounds OR Replace & return to sidebar
  const handleDropOnBookedOrderCard = (
    e: React.DragEvent,
    targetOrder: OnlineGroupedOrder,
    targetRound: SalesDeliveryRoundName
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragPayload(e);
    clearDragState();
    if (!payload || isMatching || isTransferringOrderKey !== null) return;
    if (payload.orderGroupKey === targetOrder.orderGroupKey) return;

    const draggedOrd = unassignedOrders.find((o) => o.orderGroupKey === payload.orderGroupKey);
    if (!draggedOrd) return;

    if (payload.source === 'pending_sidebar') {
      applyBucketUpdates(
        [
          { order: draggedOrd, targetBucket: targetRound },
          { order: targetOrder, targetBucket: SALES_NORMAL_ROUND_BUCKET },
        ],
        {
          title: 'แทนที่และคืนคิวเรียบร้อย',
          message: `จอง #${draggedOrd.orderNumber} ลง ${targetRound} และคืน #${targetOrder.orderNumber} กลับแถบขวาแล้ว`,
        }
      );
      return;
    }

    if (payload.source === 'round_slot' && payload.sourceRoundName) {
      if (payload.sourceRoundName === targetRound) return;
      applyBucketUpdates(
        [
          { order: draggedOrd, targetBucket: targetRound },
          { order: targetOrder, targetBucket: payload.sourceRoundName },
        ],
        {
          title: 'สลับรอบจองเรียบร้อย',
          message: `สลับ #${draggedOrd.orderNumber} (${targetRound}) ↔ #${targetOrder.orderNumber} (${payload.sourceRoundName})`,
        }
      );
    }
  };

  // 4. Drop a booked Round 1–4 card onto the Right Pending Sidebar -> return to "รอระบุรอบ / ตามรอบปกติ"
  const handleDropReturnToPendingSidebar = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragPayload(e);
    clearDragState();
    if (!payload || payload.source !== 'round_slot' || isMatching || isTransferringOrderKey !== null) {
      return;
    }
    const draggedOrd = unassignedOrders.find((o) => o.orderGroupKey === payload.orderGroupKey);
    if (!draggedOrd) return;

    applyBucketUpdates(
      [{ order: draggedOrd, targetBucket: SALES_NORMAL_ROUND_BUCKET }],
      {
        title: 'คืนเป็นงานรอระบุรอบแล้ว',
        message: `ย้าย #${draggedOrd.orderNumber} กลับไปพักในแถบขวา (รอระบุรอบ) เรียบร้อย`,
      }
    );
  };

  const getSalesRoundForOrder = (ord: OnlineGroupedOrder): SalesDeliveryRoundName => {
    if (salesOrderRoundOverrides[ord.orderGroupKey]) {
      return salesOrderRoundOverrides[ord.orderGroupKey];
    }
    const info = extractSalesPreferredTimeSlot(ord);
    if (info.suggestedRound) return info.suggestedRound;
    // For 'ตามรอบปกติ', suggest the first round that still has a vacant vehicle today
    const firstRoundWithVacancy = SALES_DELIVERY_ROUNDS.find(
      (r) => getVacantVehiclesForRound(r).length > 0
    );
    return firstRoundWithVacancy || SALES_DELIVERY_ROUNDS[0];
  };

  const handleConfirmBulkMatch = async () => {
    if (selectedOrders.length === 0) return;
    const chosenVehicleId =
      effectiveBulkVehicleValue === '__AUTO__' ||
      (isSalesPlanMode && selectedOrders.length > 1)
        ? undefined
        : effectiveBulkVehicleValue;
    await onMatchOrdersToTrucks(selectedOrders, {
      overrideTargetRoute: isSalesPlanMode ? salesBulkRound : undefined,
      overrideVehicleId: chosenVehicleId,
      label: isSalesPlanMode
        ? `${salesBulkRound} (${selectedOrders.length} ออเดอร์)`
        : `รายการที่เลือก ${selectedOrders.length} ออเดอร์`,
    });
    setSelectedOrderKeys(new Set());
    setBulkVehicleOverride(null);
  };

  const formatVehicleOptionLabel = (
    v: FleetVehicle,
    roleSuffix?: string,
    includeRoutesHint?: boolean
  ) => {
    const load = vehicleLoadMap.get(v.id);
    const maxStops = v.maxStopsPerDay ?? DEFAULT_VEHICLE_MAX_STOPS;
    const maxPacks = v.maxPacksPerDay ?? DEFAULT_VEHICLE_MAX_PACKS;
    const driverPart = v.driverName ? ` · ${v.driverName}` : '';
    const rolePart = roleSuffix ? ` [${roleSuffix}]` : '';
    const routeHint =
      includeRoutesHint && v.assignedRoutes && v.assignedRoutes.length > 0
        ? ` · ${v.assignedRoutes[0]}${v.assignedRoutes.length > 1 ? ` +${v.assignedRoutes.length - 1}` : ''}`
        : '';
    const loadPart = load
      ? ` (${load.stops}/${maxStops} จุด · ${load.packs}/${maxPacks} แพค)`
      : ` (ว่าง · ลิมิต ${maxStops} จุด)`;
    return `${v.plateNumber}${driverPart}${rolePart}${routeHint}${loadPart}`;
  };

  const renderZoneVehicleOptions = (zone: StagingZoneGroup) => {
    const regularAvailIds = new Set(zone.regularAvailableVehicles.map((v) => v.id));
    const regularUnavailIds = new Set(zone.regularUnavailableVehicles.map((v) => v.id));

    const otherAvailableVehicles = availableTodayVehicles
      .filter((v) => !regularAvailIds.has(v.id))
      .sort((a, b) => {
        const aLoad = vehicleLoadMap.get(a.id)?.stops || 0;
        const bLoad = vehicleLoadMap.get(b.id)?.stops || 0;
        if (aLoad !== bLoad) return aLoad - bLoad;
        return a.plateNumber.localeCompare(b.plateNumber, 'th');
      });

    const otherUnavailableVehicles = unavailableOrInactiveVehicles
      .filter((v) => !regularUnavailIds.has(v.id))
      .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'th'));

    const statusTag = (v: FleetVehicle) => {
      if (v.status === 'maintenance') return 'ซ่อมบำรุง';
      if (v.status === 'inactive') return 'งดใช้งาน';
      return 'หยุดวิ่งวันนี้';
    };

    return (
      <>
        {zone.regularAvailableVehicles.length === 0 && (
          <option value="__AUTO__">จัดรถอัตโนมัติตามระบบ (ยังไม่พบรถประจำสายพร้อมวิ่ง)</option>
        )}
        {zone.regularAvailableVehicles.length > 0 && (
          <optgroup label="รถประจำสายนี้ (พร้อมวิ่งวันนี้)">
            {zone.regularAvailableVehicles.map((v) => (
              <option key={`reg::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(
                  v,
                  v.routeRole === 'backup' ? 'รถเสริมประจำสาย' : 'รถประจำสาย'
                )}
              </option>
            ))}
          </optgroup>
        )}
        {otherAvailableVehicles.length > 0 && (
          <optgroup label="รถพร้อมวิ่งคันอื่นวันนี้">
            {otherAvailableVehicles.map((v) => (
              <option key={`oth::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, undefined, true)}
              </option>
            ))}
          </optgroup>
        )}
        {(zone.regularUnavailableVehicles.length > 0 || otherUnavailableVehicles.length > 0) && (
          <optgroup label="รถหยุดวิ่งวันนี้ / ซ่อม">
            {zone.regularUnavailableVehicles.map((v) => (
              <option key={`reg-unavail::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, `ประจำสาย · ${statusTag(v)}`)}
              </option>
            ))}
            {otherUnavailableVehicles.map((v) => (
              <option key={`oth-unavail::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, statusTag(v))}
              </option>
            ))}
          </optgroup>
        )}
        {zone.regularAvailableVehicles.length > 0 && (
          <option value="__AUTO__">จัดรถอัตโนมัติตามระบบ</option>
        )}
      </>
    );
  };

  const renderBulkVehicleOptions = () => {
    if (isSalesPlanMode) {
      const occupiedInBulkRound =
        occupiedVehicleIdsByRound.get(salesBulkRound) || new Set<string>();
      const vacantInBulkRound = availableTodayVehicles.filter(
        (v) => !occupiedInBulkRound.has(v.id)
      );
      const occupiedVehicles = availableTodayVehicles.filter((v) =>
        occupiedInBulkRound.has(v.id)
      );
      return (
        <>
          <option value="__AUTO__">
            {selectedOrders.length > 1
              ? `กระจายลงรถว่างอัตโนมัติ (1 ออเดอร์/คัน · ว่าง ${vacantInBulkRound.length}/${availableTodayVehicles.length})`
              : `จัดลงรถว่างอัตโนมัติในรอบนี้ (ว่าง ${vacantInBulkRound.length}/${availableTodayVehicles.length} คัน)`}
          </option>
          {selectedOrders.length <= 1 && vacantInBulkRound.length > 0 && (
            <optgroup label={`รถว่างใน ${salesBulkRound}`}>
              {vacantInBulkRound.map((v) => (
                <option key={`sales-vacant::${v.id}`} value={v.id}>
                  {v.plateNumber}
                  {v.driverName ? ` · ${v.driverName}` : ''} (ว่างในรอบนี้)
                </option>
              ))}
            </optgroup>
          )}
          {selectedOrders.length <= 1 && occupiedVehicles.length > 0 && (
            <optgroup label={`มีงานแล้ว (1/1) ใน ${salesBulkRound}`}>
              {occupiedVehicles.map((v) => (
                <option key={`sales-occ::${v.id}`} value={v.id} disabled>
                  {v.plateNumber}
                  {v.driverName ? ` · ${v.driverName}` : ''} (เต็ม 1/1 ในรอบนี้)
                </option>
              ))}
            </optgroup>
          )}
        </>
      );
    }

    const {
      regularAvailableVehicles,
      otherAvailableVehicles,
      regularUnavailableVehicles,
      otherUnavailableVehicles,
      selectedZoneNames,
    } = bulkVehicleSelection;

    const statusTag = (v: FleetVehicle) => {
      if (v.status === 'maintenance') return 'ซ่อมบำรุง';
      if (v.status === 'inactive') return 'งดใช้งาน';
      return 'หยุดวิ่งวันนี้';
    };

    const autoLabel =
      selectedZoneNames.length > 1
        ? 'จับคู่รถประจำสายอัตโนมัติ (แยกตามแต่ละโซน)'
        : 'จับคู่รถอัตโนมัติตามระบบ';

    return (
      <>
        {selectedZoneNames.length > 1 && <option value="__AUTO__">{autoLabel}</option>}
        {regularAvailableVehicles.length > 0 && (
          <optgroup
            label={
              selectedZoneNames.length > 1
                ? 'รถประจำสายของโซนที่เลือก (รวมลงคันเดียว)'
                : 'รถประจำสายนี้ (พร้อมวิ่งวันนี้)'
            }
          >
            {regularAvailableVehicles.map((v) => (
              <option key={`bulk-reg::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(
                  v,
                  v.routeRole === 'backup' ? 'รถเสริมประจำสาย' : 'รถประจำสาย'
                )}
              </option>
            ))}
          </optgroup>
        )}
        {otherAvailableVehicles.length > 0 && (
          <optgroup label="รถพร้อมวิ่งคันอื่นวันนี้">
            {otherAvailableVehicles.map((v) => (
              <option key={`bulk-oth::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, undefined, true)}
              </option>
            ))}
          </optgroup>
        )}
        {(regularUnavailableVehicles.length > 0 || otherUnavailableVehicles.length > 0) && (
          <optgroup label="รถหยุดวิ่งวันนี้ / ซ่อม">
            {regularUnavailableVehicles.map((v) => (
              <option key={`bulk-reg-unavail::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, `ประจำสาย · ${statusTag(v)}`)}
              </option>
            ))}
            {otherUnavailableVehicles.map((v) => (
              <option key={`bulk-oth-unavail::${v.id}`} value={v.id}>
                {formatVehicleOptionLabel(v, statusTag(v))}
              </option>
            ))}
          </optgroup>
        )}
        {selectedZoneNames.length <= 1 && <option value="__AUTO__">{autoLabel}</option>}
      </>
    );
  };

  return (
    <div className="space-y-4">
      {/* 1. Latest BigSeller Upload Confirmation Banner */}
      {!isSalesPlanMode && lastUploadSummary && (
        <div className="bg-white rounded-2xl border border-emerald-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
              <Cloud className="w-4 h-4" />
            </div>
            <div className="min-w-0 text-xs space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-900">
                  นำเข้าไฟล์ BigSeller เข้าคิว &ldquo;รอจัดแผน&rdquo; เรียบร้อย
                </span>
                <span className="font-mono text-[11px] text-slate-500 truncate max-w-xs">
                  {lastUploadSummary.fileName} · {lastUploadSummary.formatLabel}
                </span>
                {lastUploadSummary.syncedToSheets && (
                  <span className="text-[11px] font-semibold text-emerald-700">
                    · บันทึกลง Google Sheets ทันทีแล้ว
                  </span>
                )}
              </div>
              <div className="text-slate-600 flex items-center gap-x-2.5 gap-y-0.5 flex-wrap tabular-nums">
                <span>
                  เพิ่มใหม่{' '}
                  <strong className="font-mono text-slate-900">{lastUploadSummary.addedCount}</strong>{' '}
                  แถว
                </span>
                {lastUploadSummary.updatedUnmaskedCount > 0 && (
                  <span>
                    · ปลดที่อยู่ (***){' '}
                    <strong className="font-mono text-emerald-700">
                      {lastUploadSummary.updatedUnmaskedCount}
                    </strong>
                  </span>
                )}
                {lastUploadSummary.autoCarriedFromPriorCount > 0 && (
                  <span>
                    · ดึงจากวันก่อน{' '}
                    <strong className="font-mono text-indigo-700">
                      {lastUploadSummary.autoCarriedFromPriorCount}
                    </strong>
                  </span>
                )}
                {lastUploadSummary.skippedDuplicateCount > 0 && (
                  <span>
                    · ข้ามซ้ำ{' '}
                    <strong className="font-mono text-slate-700">
                      {lastUploadSummary.skippedDuplicateCount}
                    </strong>
                  </span>
                )}
                {lastUploadSummary.skippedAlreadyCompletedCount > 0 && (
                  <span>
                    · ข้ามส่งสำเร็จแล้ว{' '}
                    <strong className="font-mono text-slate-700">
                      {lastUploadSummary.skippedAlreadyCompletedCount}
                    </strong>
                  </span>
                )}
                {(lastUploadSummary.skippedMaskedCount > 0 ||
                  lastUploadSummary.skippedNonWaterCount > 0) && (
                  <button
                    type="button"
                    onClick={onSwitchToHeldExcludedTab}
                    className="text-amber-700 font-semibold hover:underline cursor-pointer"
                  >
                    · คัดแยกไปข้อมูลอื่น{' '}
                    {lastUploadSummary.skippedMaskedCount + lastUploadSummary.skippedNonWaterCount}{' '}
                    แถว (ดูรายละเอียด)
                  </button>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissUploadSummary}
            aria-label="ปิดแถบสรุปการอัปโหลด"
            className="self-start sm:self-center p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. Prior-Day Unassigned Staging Orders Alert Banner */}
      {priorDaySummary && (
        <div className="bg-amber-50/70 rounded-2xl border border-amber-200 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
              <Clock className="w-4 h-4" />
            </div>
            <div className="text-xs space-y-0.5 min-w-0">
              <div className="font-bold text-amber-950 tabular-nums">
                พบออเดอร์สถานะ &ldquo;รอจัดแผน&rdquo; ค้างจากวันก่อน {priorDaySummary.count} ออเดอร์ (
                {priorDaySummary.totalPacks.toLocaleString()} แพค)
              </div>
              <div className="text-amber-800">
                จากวันที่:{' '}
                {priorDaySummary.dates.map((d) => formatThaiShortDate(d)).join(', ')} —
                สามารถดึงมารวมในคิวรอจัดแผนวันนี้ได้ทันที
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isMatching}
              onClick={() => void onPullPriorDayUnassigned(priorDayUnassignedEntries, 'to_staging')}
              className="h-8 px-3 rounded-xl bg-white hover:bg-amber-100/70 text-amber-900 border border-amber-300 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              ดึงเข้าคิวรอจัดแผนวันนี้
            </button>
          </div>
        </div>
      )}

      {/* 3. Main Staging Queue Controls Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <Inbox className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-slate-900">
                {isSalesPlanMode
                  ? `คิวรอจัดแผน (งานเซลล์ ≥ 400 แพค) · วันที่ ${formatThaiShortDate(selectedPlanDate)}`
                  : `คิวรอจัดแผน (BigSeller) · วันที่ ${formatThaiShortDate(selectedPlanDate)}`}
              </div>
              <div className="text-[11px] text-slate-500">
                {isSalesPlanMode
                  ? 'ออเดอร์งานเซลล์ (Preorder & Motocycle ≥ 400 แพคสินค้าหลัก) เข้าคิวนี้โดยอัตโนมัติ — กดจับคู่ลงรถเพื่อส่งงานให้คนขับ หรือย้ายไปรอจัดงานในแผนจัดส่งออนไลน์ได้'
                  : 'ออเดอร์ในหน้านี้ถูกบันทึกพักไว้แล้ว ยังไม่ถูกส่งไปหน้าพนักงานขับรถจนกว่าจะกดจับคู่ลงรถ'}
              </div>
            </div>
          </div>

          <div className="hidden xl:block h-6 w-px bg-slate-200" />

          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
            <span>
              รอจัดแผน{' '}
              <strong className="font-mono text-sm font-bold text-amber-700">
                {visibleOrders.length}
              </strong>{' '}
              ออเดอร์
            </span>
            <span className="text-slate-300">·</span>
            <span>
              รวม{' '}
              <strong className="font-mono text-sm font-bold text-[#1D4ED8]">
                {totalVisiblePacks.toLocaleString()}
              </strong>{' '}
              แพค
            </span>
            {!isSalesPlanMode && (
              <>
                <span className="text-slate-300">·</span>
                <span>
                  <strong className="font-mono text-sm font-bold text-slate-900">
                    {visibleZoneGroups.length}
                  </strong>{' '}
                  โซนแนะนำ
                </span>
              </>
            )}
            {totalVisibleUrgentCount > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1 text-[#DC2626] font-bold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  เร่งด่วน/เกินกำหนด{' '}
                  <strong className="font-mono text-sm">{totalVisibleUrgentCount}</strong> ออเดอร์
                </span>
              </>
            )}
            {totalVisibleDeferredCount > 0 && (
              <>
                <span className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1 text-[#D97706] font-bold">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  เลื่อนส่งมา{' '}
                  <strong className="font-mono text-sm">{totalVisibleDeferredCount}</strong> ออเดอร์
                </span>
              </>
            )}
          </div>
        </div>

        {isSalesPlanMode ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => toggleRightRail()}
              title={
                isRightRailOpen
                  ? 'พับปิดแถบขวาเพื่อดูตารางรอบแบบเต็มหน้าจอ'
                  : 'เปิดแถบงานรอระบุรอบด้านขวามือเพื่อลากวางจองช่องในรอบ 1–4'
              }
              className={`h-8.5 px-3 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                isRightRailOpen
                  ? 'bg-[#12376A] hover:bg-[#1D5297] text-white border-[#12376A]'
                  : normalWaitingCount > 0
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              {isRightRailOpen ? (
                <PanelRightClose className="w-4 h-4 shrink-0" />
              ) : (
                <PanelRightOpen className="w-4 h-4 shrink-0" />
              )}
              <span>
                {isRightRailOpen
                  ? `ซ่อนแถบขวา (${normalWaitingCount})`
                  : `เปิดแถบขวา (${normalWaitingCount})`}
              </span>
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {zoneGroups.length > 1 && (
              <select
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                aria-label="กรองตามโซนแนะนำ"
                className="h-8 px-2.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:border-blue-500 max-w-[210px] cursor-pointer"
              >
                <option value="ALL">ทุกโซนแนะนำ ({zoneGroups.length})</option>
                {zoneGroups.map((g) => (
                  <option key={g.zoneName} value={g.zoneName}>
                    {g.zoneName} ({g.orders.length})
                  </option>
                ))}
              </select>
            )}

            {/* View Switcher: Zone Grouped vs Flat List */}
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setDisplayLayout('zone')}
                className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  displayLayout === 'zone'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>แยกตามโซน</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayLayout('flat')}
                className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  displayLayout === 'flat'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>รายการทั้งหมด</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3B. Sales Plan 4-Round Daily Vehicle Quota & Filter Strip */}
      {isSalesPlanMode && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {salesRoundSummary.map((r, idx) => {
              const isSelected = salesBucketFilter === r.roundName;
              const isFull = r.dailyVehicleQuota > 0 && r.vacantCount === 0;
              return (
                <button
                  key={r.roundName}
                  type="button"
                  onClick={() =>
                    setSalesBucketFilter((prev) => (prev === r.roundName ? 'ALL' : r.roundName))
                  }
                  className={`text-left rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-50/80 border-[#0F766E] text-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-900'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">
                      {idx + 1}. {r.roundName}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-semibold ${
                          r.dailyVehicleQuota === 0
                            ? 'text-rose-600'
                            : isFull
                            ? 'text-rose-600'
                            : 'text-[#0F766E]'
                        }`}
                      >
                        ใช้รถ {r.occupiedCount}/{r.dailyVehicleQuota} เที่ยว
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span>
                        {r.dailyVehicleQuota === 0
                          ? 'ยังไม่เปิดรถวันนี้'
                          : isFull
                          ? 'เต็มรอบนี้'
                          : `ว่าง ${r.vacantCount} คัน`}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-bold text-amber-700">
                      รอ {r.waitingCount}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {r.totalPacks.toLocaleString()} แพค
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filter pills for All / Normal Round */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSalesBucketFilter('ALL')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  salesBucketFilter === 'ALL'
                    ? 'bg-[#0F766E] text-white border-[#0F766E]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                แสดงทุกกลุ่ม ({unassignedOrders.length})
              </button>
              {normalWaitingCount > 0 && !isRightRailOpen && (
                <button
                  type="button"
                  onClick={() =>
                    setSalesBucketFilter((prev) =>
                      prev === SALES_NORMAL_ROUND_BUCKET ? 'ALL' : SALES_NORMAL_ROUND_BUCKET
                    )
                  }
                  className={`h-8 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    salesBucketFilter === SALES_NORMAL_ROUND_BUCKET
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-amber-50/80 text-amber-900 border-amber-200 hover:bg-amber-100/70'
                  }`}
                >
                  {SALES_NORMAL_ROUND_BUCKET} ({normalWaitingCount})
                </button>
              )}
            </div>
            <div className="text-[11px] text-slate-500">
              รถวิ่งงานเซลล์วันนี้{' '}
              <strong className="font-mono font-bold text-slate-800">
                {availableTodayVehicles.length}
              </strong>{' '}
              คัน · จำกัด <strong className="font-mono font-bold text-slate-800">1</strong> ออเดอร์ / 1 เที่ยว (วิ่งซ้ำข้ามรอบได้)
            </div>
          </div>
        </div>
      )}

      {/* 4. Sticky Multi-Select Bulk Matching Bar */}
      {selectedOrders.length > 0 && (
        <div className="sticky top-2 z-20 bg-slate-900 text-white rounded-2xl px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 shadow-md">
          <div className="flex items-center gap-2.5 text-xs tabular-nums">
            <CheckSquare className="w-4 h-4 text-blue-400 shrink-0" />
            <span>
              เลือกแล้ว{' '}
              <strong className="font-mono text-sm font-bold text-white">
                {selectedOrders.length}
              </strong>{' '}
              ออเดอร์ ·{' '}
              <strong className="font-mono text-sm font-bold text-blue-300">
                {selectedTotalPacks.toLocaleString()}
              </strong>{' '}
              แพค
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSalesPlanMode && (
              <select
                value={salesBulkRound}
                onChange={(e) => setSalesBulkRound(e.target.value as SalesDeliveryRoundName)}
                aria-label="เลือกรอบจัดส่งงานเซลล์"
                title="เลือกรอบจัดส่ง (4 เที่ยวหลัก)"
                className="h-8 px-2.5 text-xs font-semibold bg-slate-800 border border-teal-500/70 rounded-xl text-white focus:outline-none focus:border-teal-400 cursor-pointer"
              >
                {SALES_DELIVERY_ROUNDS.map((roundName) => (
                  <option key={roundName} value={roundName}>
                    {roundName}
                  </option>
                ))}
              </select>
            )}

            <select
              value={effectiveBulkVehicleValue}
              onChange={(e) => setBulkVehicleOverride(e.target.value)}
              aria-label="เลือกรถที่จะจับคู่สำหรับรายการที่เลือก"
              title="เลือกรถที่จะจับคู่กับรายการที่เลือก"
              className="h-8 px-2.5 text-xs font-medium bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-blue-400 w-full sm:w-auto max-w-full sm:max-w-[300px] cursor-pointer"
            >
              {renderBulkVehicleOptions()}
            </select>

            <button
              type="button"
              disabled={isMatching}
              onClick={() => void handleConfirmBulkMatch()}
              className={`h-8 px-3.5 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap tabular-nums ${
                isSalesPlanMode
                  ? 'bg-[#0F766E] hover:bg-teal-700'
                  : 'bg-[#1D4ED8] hover:bg-blue-600'
              }`}
            >
              {isMatching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Truck className="w-3.5 h-3.5" />
              )}
              <span>
                {isSalesPlanMode
                  ? `จัดลงรอบที่เลือก (${selectedOrders.length})`
                  : `จับคู่รถ (${selectedOrders.length})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedOrderKeys(new Set())}
              className="h-8 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              ล้างการเลือก
            </button>
          </div>
        </div>
      )}

      {/* 5. Empty State (Online mode only — Sales mode always shows the 3-round × N-slot board) */}
      {!isSalesPlanMode && totalUnassignedCount === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
            <Check className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              ไม่มีออเดอร์ BigSeller ค้างในคิวรอจัดแผน
            </h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              ออเดอร์ที่อัปโหลดเข้ามารอบวันที่ {formatThaiShortDate(selectedPlanDate)} ถูกจับคู่ลงรถเรียบร้อยแล้ว หรือยังไม่ได้อัปโหลดไฟล์รอบใหม่
              {!canUseSheets ? ' (โหมดออฟไลน์)' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onTriggerBigSellerUpload}
              className="h-9 px-4 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>อัปโหลดไฟล์ BigSeller</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToTruckTab}
              className="h-9 px-4 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>ดูแถบจัดลงรถแล้ว ({plannedTrips.length} คัน)</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : !isSalesPlanMode && visibleOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
          <div className="text-sm font-bold text-slate-800">
            ไม่พบออเดอร์รอจัดแผนตามคำค้นหาหรือโซนที่เลือก
          </div>
          {zoneFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setZoneFilter('ALL')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
            >
              แสดงทุกโซนแนะนำ
            </button>
          )}
        </div>
      ) : !isSalesPlanMode && displayLayout === 'zone' ? (
        /* 6A. ZONE-GROUPED VIEW (Online Delivery Plan only) */
        <div className="space-y-3">
          {visibleZoneGroups.map((zone) => {
            const isExpanded = Boolean(expandedZones[zone.zoneName]);
            const selectedVehicleValue =
              zoneVehicleOverrides[zone.zoneName] !== undefined
                ? zoneVehicleOverrides[zone.zoneName]
                : zone.defaultVehicleId || '__AUTO__';
            const selectedVehicleId =
              selectedVehicleValue === '__AUTO__' ? '' : selectedVehicleValue;
            const selectedVehicle = selectedVehicleId
              ? fleetVehicleById.get(selectedVehicleId)
              : undefined;
            const isSelectedRegular = selectedVehicle
              ? zone.regularAvailableVehicles.some((v) => v.id === selectedVehicle.id)
              : false;
            const isSelectedUnavailable = selectedVehicle
              ? selectedVehicle.status !== 'active' || unavailableSet.has(selectedVehicle.id)
              : false;

            const allInZoneChecked = zone.orders.every((o) =>
              selectedOrderKeys.has(o.orderGroupKey)
            );
            const someInZoneChecked =
              !allInZoneChecked &&
              zone.orders.some((o) => selectedOrderKeys.has(o.orderGroupKey));

            const selectedVehLoad = selectedVehicle
              ? vehicleLoadMap.get(selectedVehicle.id) || { stops: 0, packs: 0, tripCount: 0 }
              : null;
            const selectedVehMaxStops =
              selectedVehicle?.maxStopsPerDay ?? DEFAULT_VEHICLE_MAX_STOPS;
            const selectedVehMaxPacks =
              selectedVehicle?.maxPacksPerDay ?? DEFAULT_VEHICLE_MAX_PACKS;
            const selectedProjectedStops = selectedVehLoad
              ? selectedVehLoad.stops + zone.orders.length
              : zone.existingAssignedStops + zone.orders.length;
            const selectedProjectedPacks = selectedVehLoad
              ? selectedVehLoad.packs + zone.totalPacks
              : zone.existingAssignedPacks + zone.totalPacks;
            const isProjectedOver = selectedVehicle
              ? selectedProjectedStops > selectedVehMaxStops ||
                selectedProjectedPacks > selectedVehMaxPacks
              : selectedProjectedStops > zone.zoneCapacityStops ||
                selectedProjectedPacks > zone.zoneCapacityPacks;

            const hasUrgentAlert =
              zone.overdueCount > 0 ||
              zone.nearOverdueCriticalCount > 0 ||
              zone.repeatedDeferCount > 0;
            const hasAmberAlert =
              !hasUrgentAlert && (zone.deferredCarryoverCount > 0 || zone.dueSoonCount > 0);

            const cardBorderClass = hasUrgentAlert
              ? 'border-rose-300'
              : hasAmberAlert
              ? 'border-amber-300'
              : 'border-slate-200';

            const urgentParts: string[] = [];
            if (zone.overdueCount > 0) {
              urgentParts.push(`เกินกำหนดส่งแล้ว ${zone.overdueCount} ออเดอร์ (>7 วันทำการ)`);
            }
            if (zone.nearOverdueCriticalCount > 0) {
              urgentParts.push(
                `ใกล้เกินกำหนดส่ง ${zone.nearOverdueCriticalCount} ออเดอร์ (สูงสุด ${zone.maxBusinessDaysElapsed}/7 วันทำการ)`
              );
            }
            if (zone.repeatedDeferCount > 0) {
              urgentParts.push(
                `เลื่อนส่งซ้ำ ${zone.repeatedDeferCount} ออเดอร์ (สูงสุดรอบที่ ${zone.maxDeferRound})`
              );
            } else if (zone.deferredCarryoverCount > 0) {
              urgentParts.push(`เลื่อนส่งมาแล้ว ${zone.deferredCarryoverCount} ออเดอร์ (รอบที่ ${zone.maxDeferRound})`);
            }

            const amberParts: string[] = [];
            if (zone.deferredCarryoverCount > 0) {
              amberParts.push(
                `มีออเดอร์เลื่อนส่งมา ${zone.deferredCarryoverCount} ออเดอร์ (รอบที่ ${zone.maxDeferRound})`
              );
            }
            if (zone.dueSoonCount > 0) {
              amberParts.push(`ควรออกจัดส่งวันนี้ ${zone.dueSoonCount} ออเดอร์ (3–4 วันทำการ)`);
            }

            return (
              <div
                key={zone.zoneName}
                className={`bg-white rounded-2xl border ${cardBorderClass} overflow-hidden`}
              >
                {/* Urgent / Near-Overdue SLA / Repeated Defer Alert Strip on Zone Card */}
                {hasUrgentAlert && (
                  <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                    <div className="flex items-center gap-2 text-rose-900 min-w-0 flex-wrap">
                      <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
                      <span className="font-bold text-[#DC2626]">
                        แจ้งเตือนเร่งด่วน: {urgentParts.join(' · ')}
                      </span>
                      {zone.dueSoonCount > 0 && (
                        <span className="text-rose-700 font-medium">
                          · ควรออกวันนี้เพิ่มอีก {zone.dueSoonCount} ออเดอร์
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-[11px] font-semibold text-rose-700 hidden sm:inline">
                        ควรจับคู่ลงรถและจัดส่งก่อน
                      </span>
                      {!isExpanded && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedZones((prev) => ({
                              ...prev,
                              [zone.zoneName]: true,
                            }))
                          }
                          className="text-[11px] font-bold text-[#DC2626] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          ดูรายการด่วน
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {hasAmberAlert && (
                  <div className="px-4 py-2 bg-amber-50/80 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                    <div className="flex items-center gap-2 text-amber-950 min-w-0 flex-wrap">
                      <Clock className="w-4 h-4 text-[#D97706] shrink-0" />
                      <span className="font-bold text-amber-900">
                        {amberParts.join(' · ')}
                      </span>
                    </div>
                    {!isExpanded && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedZones((prev) => ({
                            ...prev,
                            [zone.zoneName]: true,
                          }))
                        }
                        className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        ดูรายการ
                      </button>
                    )}
                  </div>
                )}

                {/* Zone Header */}
                <div
                  className={`px-4 py-3 bg-slate-50/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${
                    isExpanded ? 'border-b border-slate-200' : ''
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={allInZoneChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someInZoneChecked;
                      }}
                      onChange={() => toggleSelectZone(zone.orders)}
                      aria-label={`เลือกทั้งหมดในโซน ${zone.zoneName}`}
                      className="mt-1 w-4 h-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500 cursor-pointer shrink-0"
                    />
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedZones((prev) => ({
                          ...prev,
                          [zone.zoneName]: !prev[zone.zoneName],
                        }))
                      }
                      className="min-w-0 text-left flex-1 cursor-pointer group"
                    >
                      <div className="flex items-center gap-2 flex-wrap tabular-nums">
                        <h3 className="text-sm font-bold text-slate-900 group-hover:text-[#1D4ED8] transition-colors">
                          {zone.zoneName}
                        </h3>
                        <span className="text-xs font-mono font-bold text-amber-700">
                          {zone.orders.length} จุด · {zone.totalPacks.toLocaleString()} แพค
                        </span>
                        {zone.deferredCarryoverCount > 0 && (
                          <span
                            className={`text-xs font-bold ${
                              zone.maxDeferRound >= 2 ? 'text-[#DC2626]' : 'text-[#D97706]'
                            }`}
                          >
                            · เลื่อนส่งมา {zone.deferredCarryoverCount} (สูงสุดรอบ {zone.maxDeferRound})
                          </span>
                        )}
                        {zone.overdueCount > 0 && (
                          <span className="text-xs font-bold text-[#DC2626]">
                            · เกินกำหนด {zone.overdueCount}
                          </span>
                        )}
                        {zone.nearOverdueCriticalCount > 0 && (
                          <span className="text-xs font-bold text-[#DC2626]">
                            · ด่วนวิกฤต {zone.nearOverdueCriticalCount}
                          </span>
                        )}
                        {zone.dueSoonCount > 0 && (
                          <span className="text-xs font-bold text-[#D97706]">
                            · ควรออกวันนี้ {zone.dueSoonCount}
                          </span>
                        )}
                        {zone.isUnmappedPostal && (
                          <span className="text-[11px] font-semibold text-amber-700">
                            · ยังไม่ผูกสายประจำ
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span>
                          ปณ.:{' '}
                          <strong className="font-mono text-slate-700">
                            {zone.postalCodes.join(', ') || '-'}
                          </strong>
                        </span>
                        {zone.districts.length > 0 && (
                          <span>· {zone.districts.slice(0, 4).join(', ')}</span>
                        )}
                        <span>·</span>
                        {selectedVehicle ? (
                          <span
                            className={
                              isSelectedUnavailable
                                ? 'text-[#DC2626] font-semibold'
                                : isProjectedOver
                                ? 'text-[#D97706] font-semibold'
                                : 'text-emerald-700 font-medium'
                            }
                          >
                            {isSelectedRegular
                              ? selectedVehicle.routeRole === 'backup'
                                ? 'รถเสริมประจำสาย'
                                : 'รถประจำสาย'
                              : 'รถที่เลือก'}
                            : {selectedVehicle.plateNumber}
                            {selectedVehicle.driverName ? ` (${selectedVehicle.driverName})` : ''}
                            {isSelectedUnavailable ? ' [หยุดวิ่ง/ซ่อม]' : ''}
                            {' · '}รวมหลังจับคู่ {selectedProjectedStops}/{selectedVehMaxStops} จุด,{' '}
                            {selectedProjectedPacks.toLocaleString()}/
                            {selectedVehMaxPacks.toLocaleString()} แพค
                            {isProjectedOver ? ' (เกินลิมิตต่อวัน)' : ''}
                          </span>
                        ) : zone.availableTruckCount > 0 ? (
                          <span
                            className={
                              isProjectedOver
                                ? 'text-[#D97706] font-semibold'
                                : 'text-emerald-700 font-medium'
                            }
                          >
                            จัดรถอัตโนมัติ · รถประจำสายพร้อมวิ่ง {zone.availableTruckCount} คัน
                            {zone.assignedTruckLabels.length > 0
                              ? ` (${zone.assignedTruckLabels.slice(0, 2).join(', ')}${
                                  zone.assignedTruckLabels.length > 2 ? '…' : ''
                                })`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-slate-500">
                            ยังไม่มีรถประจำสายพร้อมวิ่งวันนี้ (เลือกรถด้านขวา หรือให้ระบบจัดรถว่างให้อัตโนมัติ)
                          </span>
                        )}
                      </div>
                    </button>
                  </div>

                  {/* Per-Zone Vehicle Selector + Match Zone Button */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      value={selectedVehicleValue}
                      onChange={(e) =>
                        setZoneVehicleOverrides((prev) => ({
                          ...prev,
                          [zone.zoneName]: e.target.value,
                        }))
                      }
                      aria-label={`เลือกรถที่จะจับคู่สำหรับ ${zone.zoneName}`}
                      title="เลือกรถที่จะจับคู่กับงานในสายนี้ (ค่าเริ่มต้นเป็นรถประจำสาย)"
                      className={`h-8 px-2.5 text-xs font-medium bg-white border rounded-xl focus:outline-none focus:border-blue-500 max-w-[290px] cursor-pointer ${
                        isSelectedUnavailable
                          ? 'border-rose-300 text-rose-800'
                          : isSelectedRegular
                          ? 'border-emerald-300 text-slate-800'
                          : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {renderZoneVehicleOptions(zone)}
                    </select>

                    <button
                      type="button"
                      disabled={isMatching}
                      onClick={() =>
                        void onMatchOrdersToTrucks(zone.orders, {
                          overrideVehicleId: selectedVehicleId || undefined,
                          label: zone.zoneName,
                        })
                      }
                      className="h-8 px-3 rounded-xl bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap tabular-nums"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>จับคู่โซนนี้ ({zone.orders.length})</span>
                    </button>

                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedZones((prev) => ({
                          ...prev,
                          [zone.zoneName]: !prev[zone.zoneName],
                        }))
                      }
                      className="h-8 px-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <span>{isExpanded ? 'ซ่อนรายละเอียด' : 'ดูรายละเอียด'}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Zone Orders Compact Table */}
                {isExpanded && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-white border-b border-slate-100 text-[11px] font-semibold text-slate-500">
                          <th className="py-2 pl-4 pr-2 w-8" />
                          <th className="py-2 px-2">เลขออเดอร์ / แพลตฟอร์ม</th>
                          <th className="py-2 px-2">ผู้รับ / ปณ. / ที่อยู่</th>
                          <th className="py-2 px-2">สินค้า</th>
                          <th className="py-2 px-2 text-right">แพค</th>
                          <th className="py-2 px-2">SLA</th>
                          <th className="py-2 pl-2 pr-4 text-right">จัดลงรถ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {zone.orders.map((ord) => {
                          const isChecked = selectedOrderKeys.has(ord.orderGroupKey);
                          const isUrgentRow = ord.sla.isOverdue || ord.sla.priority === 'critical';
                          const isCarryoverRow = ord.carryoverMeta.isCarryover;
                          const deferRound = isCarryoverRow ? Math.max(1, ord.carryoverMeta.round) : 0;
                          const deferReasonText =
                            ord.carryoverMeta.reason || ord.carryoverMeta.deferredReason || '';
                          const { inlineLabel, tooltip } = resolveProductDisplay(ord);
                          const compactAddr = compactThaiAddress(
                            ord.address,
                            ord.city,
                            ord.postalCode
                          );
                          const mapsQuery =
                            (!ord.isMasked || isPiggybackSalesRow(ord)) &&
                            (ord.address || (ord.postalCode && ord.postalCode !== 'UNKNOWN' && ord.postalCode !== 'MASKED'))
                              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                                  [
                                    ord.address,
                                    ord.city,
                                    ord.postalCode !== 'UNKNOWN' && ord.postalCode !== 'MASKED'
                                      ? ord.postalCode
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')
                                )}`
                              : '';

                          return (
                            <tr
                              key={ord.orderGroupKey}
                              className={`transition-colors ${
                                isChecked
                                  ? 'bg-blue-50/50'
                                  : isUrgentRow || ord.carryoverMeta.isRepeated
                                  ? 'bg-rose-50/40 hover:bg-rose-50/70'
                                  : isCarryoverRow
                                  ? 'bg-amber-50/40 hover:bg-amber-50/70'
                                  : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="py-2 pl-4 pr-2 align-middle">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectOrder(ord.orderGroupKey)}
                                  aria-label={`เลือกออเดอร์ ${ord.orderNumber}`}
                                  className="w-4 h-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500 cursor-pointer"
                                />
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap">
                                {onOpenOrderDetail ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenOrderDetail(ord)}
                                    title="คลิกเพื่อดูรายละเอียดออเดอร์"
                                    className="font-mono font-bold text-[#1D4ED8] hover:text-blue-800 hover:underline decoration-blue-400 underline-offset-2 tabular-nums text-left cursor-pointer"
                                  >
                                    {ord.orderNumber}
                                  </button>
                                ) : (
                                  <div className="font-mono font-bold text-slate-900 tabular-nums">
                                    {ord.orderNumber}
                                  </div>
                                )}
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                                  <span>{ord.platform || '-'}</span>
                                  {renderOrderTaxBadge(ord)}
                                </div>
                                {isCarryoverRow && (
                                  <div
                                    className={`text-[11px] font-bold tabular-nums mt-0.5 max-w-[230px] truncate ${
                                      deferRound >= 2 ? 'text-[#DC2626]' : 'text-[#D97706]'
                                    }`}
                                    title={ord.carryoverMeta.detailLabel}
                                  >
                                    เลื่อนส่งรอบที่ {deferRound}
                                    {ord.carryoverMeta.fromDateLabel
                                      ? ` · จาก ${ord.carryoverMeta.fromDateLabel}`
                                      : ''}
                                    {deferReasonText ? ` · ${deferReasonText}` : ''}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 min-w-[200px] max-w-[320px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-semibold text-slate-800 truncate">
                                    {ord.recipientName || '-'}
                                  </span>
                                  <span className="font-mono text-[11px] font-bold text-[#1D4ED8] shrink-0 tabular-nums">
                                    {ord.postalCode}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1 min-w-0">
                                  <span className="truncate" title={ord.address}>
                                    {compactAddr || '-'}
                                  </span>
                                  {mapsQuery && (
                                    <a
                                      href={mapsQuery}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-blue-600 hover:text-blue-800 shrink-0"
                                      title="เปิดที่อยู่ใน Google Maps"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-2 min-w-[140px] max-w-[220px]">
                                <div className="text-slate-700 font-medium truncate" title={tooltip}>
                                  {inlineLabel}
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-bold text-[#1D4ED8] tabular-nums whitespace-nowrap">
                                {ord.totalPacks}
                              </td>
                              <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                                <span
                                  className={`text-[11px] ${getSlaTextClasses(ord.sla.priority)}`}
                                  title={ord.sla.detailLabel}
                                >
                                  {ord.sla.shortLabel || '-'}
                                </span>
                              </td>
                              <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {isSalesPlanMode && onTransferOrderToPiggyback && (
                                    <button
                                      type="button"
                                      disabled={isMatching || isTransferringOrderKey !== null}
                                      onClick={() => void onTransferOrderToPiggyback(ord)}
                                      title="ย้ายออเดอร์นี้ไปคิวรอจัดงาน (แผนจัดส่งออนไลน์)"
                                      className="h-7 px-2 rounded-lg bg-white hover:bg-cyan-50 text-cyan-700 border border-slate-200 hover:border-cyan-300 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                    >
                                      {isTransferringOrderKey === ord.orderGroupKey ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <ArrowLeftRight className="w-3 h-3" />
                                      )}
                                      <span>ย้ายไปรอจัดงาน</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isMatching || isTransferringOrderKey !== null}
                                    onClick={() =>
                                      void onMatchOrdersToTrucks([ord], {
                                        overrideVehicleId: selectedVehicleId || undefined,
                                        label: `ออเดอร์ ${ord.orderNumber}`,
                                      })
                                    }
                                    className="h-7 px-2.5 rounded-lg bg-white hover:bg-blue-50 text-[#1D4ED8] border border-slate-200 hover:border-blue-300 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                  >
                                    จับคู่ลงรถ
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : isSalesPlanMode ? (
        /* 6B-SALES. 4-ROUND × N-SLOT BOOKING GRID (N = daily active vehicles, with advisory >550 pack warning) */
        <div className="space-y-4">
          {(() => {
            const over550StagingOrders = unassignedOrders.filter(
              (o) => o.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS
            );
            if (over550StagingOrders.length === 0) return null;
            return (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/85 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#C98A2E] text-white flex items-center justify-center shrink-0 mt-0.5">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs sm:text-sm font-extrabold text-amber-950">
                      แจ้งเตือน: พบออเดอร์เกิน {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค จำนวน{' '}
                      {over550StagingOrders.length} รายการ — จัดลงรถได้ปกติหากเป็นรถสิบล้อ/เทรลเลอร์ หรือกดแตกรถได้
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {over550StagingOrders.map((overOrd) => {
                        const recTrucks = Math.ceil(
                          overOrd.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS
                        );
                        return (
                          <button
                            key={overOrd.orderGroupKey}
                            type="button"
                            disabled={isMatching}
                            onClick={() => onSplitSalesOrder?.(overOrd)}
                            className="h-7 px-2.5 rounded-lg bg-white hover:bg-[#C98A2E] text-amber-900 hover:text-white border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums"
                          >
                            <GitBranch className="w-3 h-3 shrink-0" />
                            <span className="font-mono">#{overOrd.orderNumber}</span>
                            <span>
                              ({overOrd.totalPacks.toLocaleString()} แพค · แตกรถ {recTrucks} คัน)
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {(() => {
            const pendingSidebarNode = (
              <SalesPendingDragSidebar
                selectedPlanDate={selectedPlanDate}
                formatThaiShortDate={formatThaiShortDate}
                pendingRoundOrders={normalWaitingEntries}
                priorDayWaitingCount={priorDayUnassignedEntries.length}
                activeDragItem={activeDragItem}
                isSidebarReturnHover={isSidebarReturnHover}
                isBusy={isMatching || isTransferringOrderKey !== null}
                isTransferringOrderKey={isTransferringOrderKey}
                onClose={() => toggleRightRail(false)}
                onStartDragPendingOrder={(e, payload) => handleStartStagingDrag(e, payload)}
                onEndDrag={clearDragState}
                onSidebarDragOver={(e) => {
                  if (activeDragItem?.source !== 'round_slot') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (!isSidebarReturnHover) setIsSidebarReturnHover(true);
                }}
                onSidebarDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setIsSidebarReturnHover(false);
                  }
                }}
                onSidebarDropReturn={handleDropReturnToPendingSidebar}
                onOpenOrderDetail={onOpenOrderDetail}
                onSplitSalesOrder={onSplitSalesOrder}
                onTransferOrderToPiggyback={onTransferOrderToPiggyback}
                onPullPriorDayToStaging={
                  priorDayUnassignedEntries.length > 0
                    ? () => onPullPriorDayUnassigned(priorDayUnassignedEntries, 'to_staging')
                    : undefined
                }
                resolveProductDisplay={resolveProductDisplay}
                renderOrderTaxBadge={renderOrderTaxBadge}
              />
            );

            return (
              <div
                className={
                  isRightRailOpen
                    ? 'grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_240px] 2xl:grid-cols-[minmax(0,1fr)_260px] gap-3 items-stretch xl:min-h-[520px]'
                    : 'space-y-4'
                }
              >
                <div className="min-w-0 space-y-4">
          {visibleSalesWaitingRoundGroups.map((group) => {
            const groupOrders = group.entries.map((e) => e.ord);
            const over550GroupOrders = groupOrders.filter(
              (o) => o.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS
            );
            const targetRoundForBatch = !group.isNormalBucket
              ? (group.bucket as SalesDeliveryRoundName)
              : null;
            const roundIndex = targetRoundForBatch
              ? SALES_DELIVERY_ROUNDS.indexOf(targetRoundForBatch) + 1
              : 0;
            const slotGroup = targetRoundForBatch
              ? salesRoundSlotGroupMap.get(targetRoundForBatch)
              : undefined;
            const assignedSlotsInRound = slotGroup
              ? slotGroup.slots.filter((s) => !s.isEmpty && s.trip)
              : [];
            const vacantInGroupRound = targetRoundForBatch
              ? getVacantVehiclesForRound(targetRoundForBatch)
              : [];
            const batchMatchCount = Math.min(groupOrders.length, vacantInGroupRound.length);
            const totalBookedOrAssigned = group.entries.length + assignedSlotsInRound.length;
            const emptySlotCount = !group.isNormalBucket
              ? Math.max(0, group.dailyVehicleQuota - totalBookedOrAssigned)
              : 0;

            return (
              <section
                key={group.bucket}
                className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
              >
                {/* Round / Bucket Header */}
                <div
                  className={`px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    group.isNormalBucket ? 'bg-amber-50/50' : 'bg-slate-50/80'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                      {!group.isNormalBucket && (
                        <span className="w-6 h-6 rounded-md bg-[#0F766E] text-white text-xs font-bold inline-flex items-center justify-center shrink-0">
                          {roundIndex}
                        </span>
                      )}
                      <h4 className="text-sm font-bold text-slate-900">{group.bucket}</h4>
                      {!group.isNormalBucket && (
                        <span className="text-xs font-semibold text-slate-700 tabular-nums">
                          · จอง/จัดแล้ว{' '}
                          <strong className="font-mono text-slate-900">
                            {totalBookedOrAssigned}/{group.dailyVehicleQuota}
                          </strong>{' '}
                          ช่อง
                        </span>
                      )}
                      <span className="text-xs font-semibold text-amber-700 tabular-nums">
                        · รอจัด {group.entries.length} งาน
                      </span>
                      {!group.isNormalBucket && (
                        <span
                          className={`text-xs font-semibold tabular-nums ${
                            emptySlotCount > 0 ? 'text-[#0F766E]' : 'text-rose-600'
                          }`}
                        >
                          · ว่าง {emptySlotCount} ช่อง
                        </span>
                      )}
                      {group.totalPacks > 0 && (
                        <span className="text-xs font-mono font-bold text-[#1D4ED8] tabular-nums">
                          · {group.totalPacks.toLocaleString()} แพค
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                      {group.isNormalBucket ? (
                        <span className="text-amber-800 font-medium">
                          เซลล์ระบุ &ldquo;ตามรอบปกติ&rdquo; — กดปุ่มเลือกรอบ (รอบ 1–4) บนการ์ดเพื่อสลับเข้าตารางรอบจัดส่งได้ทันที
                        </span>
                      ) : (
                        <span>
                          ตารางแสดงครบ{' '}
                          <strong className="font-mono text-slate-700">
                            {group.dailyVehicleQuota} ช่อง
                          </strong>{' '}
                          ตามรถเข้าวิ่งงานวันนี้ · กดปุ่ม รอบ 1 / รอบ 2 / รอบ 3 / รอบ 4 บนการ์ดเพื่อสลับรอบแบบเรียลไทม์
                        </span>
                      )}
                    </div>
                  </div>

                  {!group.isNormalBucket && targetRoundForBatch && groupOrders.length > 0 && (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {over550GroupOrders.length > 0 && onSplitSalesOrder && (
                        <button
                          type="button"
                          disabled={isMatching}
                          onClick={() => onSplitSalesOrder(over550GroupOrders[0])}
                          title="เลือกแตกรถสำหรับออเดอร์เกิน 550 แพค (ไม่บังคับ)"
                          className="h-8 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>แตกรถ ({over550GroupOrders.length})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={
                          isMatching ||
                          isTransferringOrderKey !== null ||
                          batchMatchCount === 0
                        }
                        onClick={() =>
                          void onMatchOrdersToTrucks(
                            groupOrders.slice(0, batchMatchCount),
                            {
                              overrideTargetRoute: targetRoundForBatch,
                              label: `${targetRoundForBatch} (${batchMatchCount} ออเดอร์)`,
                            }
                          )
                        }
                        title={
                          batchMatchCount === 0
                            ? 'ไม่มีรถว่างเหลือในรอบนี้แล้ว กรุณาสลับออเดอร์ไปรอบอื่นหรือเพิ่มรถวิ่งงาน'
                            : `จับคู่ ${batchMatchCount} ออเดอร์ลงรถว่างใน ${targetRoundForBatch}`
                        }
                        className="h-8 px-3 rounded-xl bg-[#0F766E] hover:bg-teal-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap tabular-nums"
                      >
                        {isMatching ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {batchMatchCount > 0
                            ? `จัดลงรถว่างอัตโนมัติ (${batchMatchCount}/${groupOrders.length})`
                            : 'รถรอบนี้เต็มแล้ว'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Slot Grid Body */}
                <div className={isRightRailOpen ? 'p-2.5 sm:p-3' : 'p-3 sm:p-4'}>
                  {!group.isNormalBucket &&
                  group.dailyVehicleQuota === 0 &&
                  totalBookedOrAssigned === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-4 py-5 text-center text-xs text-slate-500">
                      ยังไม่ได้เปิดรถเข้าวิ่งงานวันนี้ — กรุณากดปุ่ม &ldquo;รถวิ่งวันนี้&rdquo; ด้านบนเพื่อกำหนดจำนวนช่องของแต่ละรอบ
                    </div>
                  ) : (
                    <div
                      className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 ${
                        isRightRailOpen ? 'gap-2' : 'gap-2.5'
                      }`}
                    >
                      {/* 1. Booked / Waiting Order Cards */}
                      {group.entries.map(({ ord, timeSlotLabel }, entryIdx) => {
                        const slotNum = entryIdx + 1;
                        const isChecked = selectedOrderKeys.has(ord.orderGroupKey);
                        const isCarryoverRow = ord.carryoverMeta.isCarryover;
                        const deferRound = isCarryoverRow
                          ? Math.max(1, ord.carryoverMeta.round)
                          : 0;
                        const chosenSalesRound = getSalesRoundForOrder(ord);
                        const occupiedInChosenRound =
                          occupiedVehicleIdsByRound.get(chosenSalesRound) || new Set<string>();
                        const vacantInChosenRound = availableTodayVehicles.filter(
                          (v) => !occupiedInChosenRound.has(v.id)
                        );
                        const rawSelectedVeh =
                          salesOrderVehicleOverrides[ord.orderGroupKey] || '__AUTO__';
                        const selectedVehValue =
                          rawSelectedVeh !== '__AUTO__' &&
                          occupiedInChosenRound.has(rawSelectedVeh)
                            ? '__AUTO__'
                            : rawSelectedVeh;
                        const { inlineLabel, tooltip } = resolveProductDisplay(ord);
                        const compactAddr = compactThaiAddress(
                          ord.address,
                          ord.city,
                          ord.postalCode
                        );
                        const isOverQuotaSlot =
                          !group.isNormalBucket &&
                          group.dailyVehicleQuota > 0 &&
                          slotNum > group.dailyVehicleQuota;

                        const canDragCard =
                          !isMatching &&
                          isTransferringOrderKey === null &&
                          Boolean(targetRoundForBatch);
                        const isDraggingThisCard =
                          activeDragItem?.orderGroupKey === ord.orderGroupKey;
                        const cardTargetKey = `booked-${ord.orderGroupKey}`;
                        const canAcceptDropOnCard =
                          Boolean(targetRoundForBatch) &&
                          Boolean(activeDragItem) &&
                          !isDraggingThisCard &&
                          (activeDragItem?.source === 'pending_sidebar' ||
                            (activeDragItem?.source === 'round_slot' &&
                              activeDragItem.sourceRoundName !== targetRoundForBatch));
                        const isDropHoverCard =
                          canAcceptDropOnCard && dragOverTargetKey === cardTargetKey;

                        return (
                          <div
                            key={ord.orderGroupKey}
                            draggable={canDragCard}
                            onDragStart={(e) => {
                              if (!canDragCard || !targetRoundForBatch) {
                                e.preventDefault();
                                return;
                              }
                              handleStartStagingDrag(e, {
                                source: 'round_slot',
                                orderGroupKey: ord.orderGroupKey,
                                orderNumber: ord.orderNumber,
                                totalPacks: ord.totalPacks,
                                sourceBucket: group.bucket,
                                sourceRoundName: targetRoundForBatch,
                              });
                            }}
                            onDragEnd={clearDragState}
                            onDragOver={(e) => {
                              if (!canAcceptDropOnCard) return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              if (dragOverTargetKey !== cardTargetKey) {
                                setDragOverTargetKey(cardTargetKey);
                              }
                            }}
                            onDragLeave={(e) => {
                              if (
                                !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                                dragOverTargetKey === cardTargetKey
                              ) {
                                setDragOverTargetKey(null);
                              }
                            }}
                            onDrop={(e) => {
                              if (!canAcceptDropOnCard || !targetRoundForBatch) return;
                              handleDropOnBookedOrderCard(e, ord, targetRoundForBatch);
                            }}
                            className={`rounded-xl border flex flex-col justify-between transition-all text-xs ${
                              isRightRailOpen ? 'p-2.5 gap-2' : 'p-3 gap-2.5'
                            } ${
                              isDraggingThisCard
                                ? 'opacity-45 scale-[0.98] border-[#1D5297] bg-blue-50/35'
                                : isDropHoverCard
                                ? activeDragItem?.source === 'round_slot'
                                  ? 'border-[#1D5297] bg-blue-50/40 ring-2 ring-blue-300/70'
                                  : 'border-[#C98A2E] bg-amber-50/40 ring-2 ring-amber-300/70'
                                : isChecked
                                ? 'bg-teal-50/50 border-[#0F766E] ring-1 ring-[#0F766E]/30'
                                : isOverQuotaSlot
                                ? 'bg-rose-50/40 border-rose-300'
                                : isCarryoverRow
                                ? 'bg-amber-50/40 border-amber-300'
                                : 'bg-white border-slate-200 hover:border-teal-300 shadow-2xs'
                            } ${canDragCard ? 'cursor-grab active:cursor-grabbing' : ''}`}
                          >
                            {/* Dynamic Swap / Replace Banner when dragging another card over */}
                            {isDropHoverCard && (
                              <div
                                className={`-mx-1 -mt-1 px-2 py-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 text-center ${
                                  activeDragItem?.source === 'round_slot'
                                    ? 'bg-[#1D5297] text-white'
                                    : 'bg-[#C98A2E] text-white'
                                }`}
                              >
                                <ArrowLeftRight className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  {activeDragItem?.source === 'round_slot'
                                    ? `สลับรอบกับ #${ord.orderNumber}`
                                    : `แทนที่และคืน #${ord.orderNumber} กลับแถบขวา`}
                                </span>
                              </div>
                            )}

                            {/* Top Row: Slot #, Checkbox & Packs */}
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1 min-w-0">
                                  {canDragCard && (
                                    <GripVertical
                                      className="w-3.5 h-3.5 text-slate-400 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onChange={() => toggleSelectOrder(ord.orderGroupKey)}
                                    aria-label={`เลือกออเดอร์ ${ord.orderNumber}`}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-[#0F766E] focus:ring-teal-500 cursor-pointer shrink-0"
                                  />
                                  <span
                                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
                                      isOverQuotaSlot
                                        ? 'bg-rose-100 text-rose-700'
                                        : group.isNormalBucket
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-teal-50 text-[#0F766E] border border-teal-200/80'
                                    }`}
                                  >
                                    {group.isNormalBucket
                                      ? `รอระบุ #${slotNum}`
                                      : isOverQuotaSlot
                                      ? `เกินช่อง #${slotNum}`
                                      : `ช่องที่ ${slotNum}`}
                                  </span>
                                  <span className="text-[10px] font-semibold text-amber-700 truncate">
                                    รอจัดรถ
                                  </span>
                                </div>
                                <span className="font-mono font-extrabold text-[#1D4ED8] text-xs tabular-nums shrink-0">
                                  {ord.totalPacks.toLocaleString()} แพค
                                </span>
                              </div>

                              {/* Clickable Order Number + Preferred Time */}
                              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                {onOpenOrderDetail ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenOrderDetail(ord)}
                                    title="คลิกเพื่อดูรายละเอียด / แก้ไขออเดอร์"
                                    className="font-mono font-bold text-[#0F766E] hover:text-teal-800 hover:underline underline-offset-2 text-xs tabular-nums text-left cursor-pointer"
                                  >
                                    #{ord.orderNumber}
                                  </button>
                                ) : (
                                  <span className="font-mono font-bold text-slate-900 text-xs tabular-nums">
                                    #{ord.orderNumber}
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center gap-0.5 text-[10.5px] font-semibold truncate max-w-[130px] ${
                                    group.isNormalBucket ? 'text-amber-700' : 'text-teal-700'
                                  }`}
                                  title={timeSlotLabel}
                                >
                                  <Clock className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{timeSlotLabel}</span>
                                </span>
                              </div>

                              {/* Recipient, Address & Product */}
                              <div className="space-y-0.5 pt-0.5 border-t border-slate-100">
                                <div className="flex items-center justify-between gap-1">
                                  <div
                                    className="font-bold text-slate-900 truncate"
                                    title={ord.recipientName || '-'}
                                  >
                                    {ord.recipientName || '-'}
                                  </div>
                                  {renderOrderTaxBadge(ord)}
                                </div>
                                <div className="flex items-center gap-1 flex-wrap">
                                  {(() => {
                                    const md = parseMultiDropMeta(ord.sellerNote);
                                    if (!md) return null;
                                    const isCollector =
                                      md.paymentCollectionMode === 'split' ||
                                      md.stopNumber === md.lumpSumStopNumber;
                                    return (
                                      <span
                                        title={`ออเดอร์ส่งหลายจุด บิลแม่ ${md.parentOrderNumber} (จุด ${md.stopNumber}/${md.totalStops})`}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-[10px] font-bold text-violet-800 max-w-full truncate"
                                      >
                                        <MapPin className="w-2.5 h-2.5 text-violet-600 shrink-0" />
                                        <span className="truncate">
                                          จุด {md.stopNumber}/{md.totalStops} ·{' '}
                                          {md.paymentCollectionMode === 'lump_sum'
                                            ? isCollector
                                              ? 'เก็บรวมจุดนี้'
                                              : `฿0 (เก็บจุด ${md.lumpSumStopNumber})`
                                            : 'แยกเก็บ'}
                                        </span>
                                      </span>
                                    );
                                  })()}
                                  {ord.billNumber ? (
                                    <span
                                      title={`หมายเลขบิล: ${ord.billNumber}`}
                                      className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 font-mono text-[10px] font-bold text-teal-800 truncate max-w-full"
                                    >
                                      บิล: {ord.billNumber}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                                      รอเปิดบิล
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="text-[11px] text-slate-500 truncate"
                                  title={ord.address || '-'}
                                >
                                  {compactAddr || '-'}
                                </div>
                                <div
                                  className="text-[11px] text-slate-700 font-medium truncate"
                                  title={tooltip}
                                >
                                  {inlineLabel}
                                </div>
                                {isCarryoverRow && (
                                  <div className="text-[10px] font-bold text-amber-700 truncate">
                                    เลื่อนส่งรอบที่ {deferRound}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Advisory Warning Banner for Orders > 550 Packs (non-blocking: supports 10-wheeler / trailer) */}
                            {ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS && (
                              <div className="rounded-lg bg-amber-50 border border-amber-300 px-2 py-1.5 flex items-center justify-between gap-1.5">
                                <span className="text-[10px] font-bold text-amber-900 leading-tight">
                                  เกิน {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค · จัดรถใหญ่ได้ หรือแตกรถ{' '}
                                  {Math.ceil(ord.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS)} คัน
                                </span>
                                {onSplitSalesOrder && (
                                  <button
                                    type="button"
                                    disabled={isMatching}
                                    onClick={() => onSplitSalesOrder(ord)}
                                    title={`แตกออเดอร์ #${ord.orderNumber} (${ord.totalPacks.toLocaleString()} แพค) เป็นหลายคัน (ไม่บังคับ)`}
                                    className="h-6 px-2 rounded-md bg-[#C98A2E] hover:bg-[#b57a24] text-white text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                  >
                                    <GitBranch className="w-3 h-3" />
                                    <span>แตกรถ</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Real-Time 1-Click Round Switcher (รอบ 1 / รอบ 2 / รอบ 3 / รอบ 4) */}
                            <div className="space-y-2 pt-1.5 border-t border-slate-100">
                              <div className="space-y-1">
                                <div className="text-[10px] font-semibold text-slate-500">
                                  สลับรอบส่งทันที:
                                </div>
                                <div className="grid grid-cols-4 gap-1">
                                  {SALES_DELIVERY_ROUNDS.map((rName, rIdx) => {
                                    const isActiveRound =
                                      !group.isNormalBucket && group.bucket === rName;
                                    const shortRoundTitle = `รอบ ${rIdx + 1}`;
                                    return (
                                      <button
                                        key={rName}
                                        type="button"
                                        disabled={isActiveRound || isMatching}
                                        onClick={() => {
                                          setSalesOrderRoundOverrides((prev) => {
                                            const next = { ...prev };
                                            delete next[ord.orderGroupKey];
                                            return next;
                                          });
                                          setSalesOrderVehicleOverrides((prev) => {
                                            const next = { ...prev };
                                            delete next[ord.orderGroupKey];
                                            return next;
                                          });
                                          if (onSwitchSalesOrderRound) {
                                            void onSwitchSalesOrderRound(ord, rName);
                                          } else {
                                            setSalesOrderRoundOverrides((prev) => ({
                                              ...prev,
                                              [ord.orderGroupKey]: rName,
                                            }));
                                          }
                                        }}
                                        title={`ย้ายออเดอร์ ${ord.orderNumber} ไป ${rName}`}
                                        className={`h-6 rounded-lg text-[10px] font-bold transition-colors cursor-pointer disabled:cursor-default tabular-nums ${
                                          isActiveRound
                                            ? 'bg-[#0F766E] text-white shadow-2xs'
                                            : 'bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-[#0F766E] border border-slate-200 hover:border-teal-300'
                                        }`}
                                      >
                                        {shortRoundTitle}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Assign Truck Selector + Action Buttons (Always enabled; >550 packs shows warning only) */}
                              <div className="flex items-center gap-1">
                                <select
                                  value={selectedVehValue}
                                  onChange={(e) =>
                                    setSalesOrderVehicleOverrides((prev) => ({
                                      ...prev,
                                      [ord.orderGroupKey]: e.target.value,
                                    }))
                                  }
                                  aria-label={`เลือกรถสำหรับ ${ord.orderNumber}`}
                                  className="h-7 flex-1 min-w-0 px-1.5 text-[10.5px] font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#0F766E] cursor-pointer"
                                >
                                  <option value="__AUTO__">
                                    {vacantInChosenRound.length > 0
                                      ? `รถว่าง (${vacantInChosenRound.length})`
                                      : 'รถเต็ม (0)'}
                                  </option>
                                  {vacantInChosenRound.map((v) => (
                                    <option key={v.id} value={v.id}>
                                      {v.plateNumber}
                                      {v.driverName ? ` · ${v.driverName}` : ''}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={
                                    isMatching ||
                                    isTransferringOrderKey !== null ||
                                    vacantInChosenRound.length === 0
                                  }
                                  onClick={() =>
                                    void onMatchOrdersToTrucks([ord], {
                                      overrideTargetRoute: chosenSalesRound,
                                      overrideVehicleId:
                                        selectedVehValue === '__AUTO__'
                                          ? undefined
                                          : selectedVehValue,
                                      label: `${chosenSalesRound} · ${ord.orderNumber}`,
                                    })
                                  }
                                  title={
                                    vacantInChosenRound.length === 0
                                      ? 'รถในรอบนี้เต็มแล้วทุกคัน'
                                      : `จัด ${ord.orderNumber} ลง ${chosenSalesRound}`
                                  }
                                  className="h-7 px-2 rounded-lg bg-[#0F766E] hover:bg-teal-700 text-white text-[10.5px] font-bold transition-colors cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
                                >
                                  จัดรถ
                                </button>
                              </div>
                              {onTransferOrderToPiggyback && (
                                <button
                                  type="button"
                                  disabled={isMatching || isTransferringOrderKey !== null}
                                  onClick={() => void onTransferOrderToPiggyback(ord)}
                                  title="ย้ายออเดอร์นี้ไปคิวรอจัดงาน (แผนจัดส่งออนไลน์)"
                                  aria-label={`ย้ายออเดอร์ ${ord.orderNumber} ไปรอจัดงาน`}
                                  className="w-full h-7 px-2 rounded-lg bg-white hover:bg-cyan-50 text-cyan-700 border border-slate-200 hover:border-cyan-300 text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                >
                                  {isTransferringOrderKey === ord.orderGroupKey ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ArrowLeftRight className="w-3 h-3" />
                                  )}
                                  <span>ย้ายไปรอจัดงาน</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {/* 2. Already Dispatched Slots in this Round (Locked from drag overwrite) */}
                      {!group.isNormalBucket &&
                        assignedSlotsInRound.map((slot, aIdx) => {
                          const slotNum = group.entries.length + aIdx + 1;
                          const trip = slot.trip!;
                          const firstOrd = trip.orders[0];
                          const lockedKey = `locked-${slot.slotKey}`;
                          const isLockedHover =
                            Boolean(activeDragItem) && dragOverTargetKey === lockedKey;
                          return (
                            <div
                              key={`assigned-${slot.slotKey}`}
                              onDragOver={(e) => {
                                if (!activeDragItem) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'none';
                                if (dragOverTargetKey !== lockedKey) {
                                  setDragOverTargetKey(lockedKey);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (
                                  !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                                  dragOverTargetKey === lockedKey
                                ) {
                                  setDragOverTargetKey(null);
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                clearDragState();
                              }}
                              className={`rounded-xl border p-3 flex flex-col justify-between gap-2 text-xs transition-all ${
                                isLockedHover
                                  ? 'border-rose-400 bg-rose-50/50 ring-2 ring-rose-200'
                                  : 'border-emerald-200 bg-emerald-50/40'
                              }`}
                            >
                              {isLockedHover && (
                                <div className="-mx-1 -mt-1 px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center gap-1">
                                  <Lock className="w-3 h-3 shrink-0" />
                                  <span>ล็อกอยู่ · ช่องนี้จัดลงรถแล้ว</span>
                                </div>
                              )}
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold tabular-nums">
                                    ช่องที่ {slotNum}
                                  </span>
                                  <span className="text-[10px] font-bold text-emerald-700">
                                    จัดลงรถแล้ว
                                  </span>
                                </div>
                                {firstOrd && (
                                  <div className="flex items-center justify-between gap-1">
                                    {onOpenOrderDetail ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenOrderDetail(firstOrd)}
                                        className="font-mono font-bold text-[#0F766E] hover:underline text-xs cursor-pointer text-left truncate"
                                      >
                                        #{firstOrd.orderNumber}
                                      </button>
                                    ) : (
                                      <span className="font-mono font-bold text-slate-800 text-xs truncate">
                                        #{firstOrd.orderNumber}
                                      </span>
                                    )}
                                    <span className="font-mono font-bold text-[#1D4ED8] text-[11px] tabular-nums shrink-0">
                                      {trip.totalPacks.toLocaleString()} แพค
                                    </span>
                                  </div>
                                )}
                                <div className="font-semibold text-slate-800 truncate">
                                  {firstOrd?.recipientName || '-'}
                                </div>
                                <div className="text-[11px] text-slate-600 truncate">
                                  {trip.vehiclePlate || slot.vehicle?.plateNumber || 'ยังไม่ระบุรถ'}
                                  {trip.driverName ? ` · ${trip.driverName}` : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={onSwitchToTruckTab}
                                className="h-7 w-full rounded-lg bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10.5px] font-bold transition-colors cursor-pointer"
                              >
                                ดูในจัดลงรถแล้ว →
                              </button>
                            </div>
                          );
                        })}

                      {/* 3. Remaining Vacant Daily Vehicle Slots (Drop Zones to Reserve Round) */}
                      {!group.isNormalBucket &&
                        targetRoundForBatch &&
                        Array.from({ length: emptySlotCount }).map((_, eIdx) => {
                          const slotNum = totalBookedOrAssigned + eIdx + 1;
                          const sampleVeh = vacantInGroupRound[eIdx];
                          const emptyKey = `empty-${group.bucket}-${slotNum}`;
                          const canAcceptVacantDrop =
                            Boolean(activeDragItem) &&
                            !(
                              activeDragItem?.source === 'round_slot' &&
                              activeDragItem.sourceRoundName === targetRoundForBatch
                            );
                          const isVacantHover =
                            canAcceptVacantDrop && dragOverTargetKey === emptyKey;

                          return (
                            <div
                              key={emptyKey}
                              onDragOver={(e) => {
                                if (!canAcceptVacantDrop) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverTargetKey !== emptyKey) {
                                  setDragOverTargetKey(emptyKey);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (
                                  !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                                  dragOverTargetKey === emptyKey
                                ) {
                                  setDragOverTargetKey(null);
                                }
                              }}
                              onDrop={(e) => {
                                if (!canAcceptVacantDrop) return;
                                handleDropOnVacantRoundSlot(e, targetRoundForBatch);
                              }}
                              className={`rounded-xl border-2 border-dashed p-3 flex flex-col items-center justify-center text-center gap-1 min-h-[140px] text-xs transition-all ${
                                isVacantHover
                                  ? 'border-[#12376A] bg-blue-50/75 ring-2 ring-[#1D5297]/30 scale-[1.01]'
                                  : canAcceptVacantDrop
                                  ? 'border-teal-400/70 bg-teal-50/20'
                                  : 'border-slate-300 bg-slate-50/50'
                              }`}
                            >
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                                  isVacantHover
                                    ? 'bg-[#12376A] text-white'
                                    : 'bg-slate-200/80 text-slate-600'
                                }`}
                              >
                                {isVacantHover ? 'ปล่อยเพื่อจองช่องนี้' : `ช่องที่ ${slotNum}`}
                              </span>
                              <div
                                className={`font-semibold mt-0.5 ${
                                  isVacantHover ? 'text-[#12376A]' : 'text-slate-500'
                                }`}
                              >
                                {isVacantHover && activeDragItem
                                  ? `จอง #${activeDragItem.orderNumber} ลง${targetRoundForBatch}`
                                  : canAcceptVacantDrop
                                  ? 'วางการ์ดที่นี่เพื่อจองรอบ'
                                  : 'ช่องว่าง (0/1 งาน)'}
                              </div>
                              {sampleVeh && (
                                <div className="text-[10.5px] text-slate-400 truncate max-w-full">
                                  {sampleVeh.plateNumber}
                                  {sampleVeh.driverName ? ` · ${sampleVeh.driverName}` : ''}
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
                </div>

                {/* Desktop Full-Height Right-Side Pending Orders Rail (anchored to left round slots height) */}
                {isRightRailOpen && (
                  <div className="hidden xl:block min-w-0 relative">
                    <div className="absolute inset-0 flex flex-col">
                      {pendingSidebarNode}
                    </div>
                  </div>
                )}

                {/* Tablet / Mobile Slide-Over Drawer for Right-Side Pending Orders Rail */}
                {isRightRailOpen && (
                  <div className="fixed inset-0 z-40 xl:hidden flex justify-end">
                    <div
                      className="fixed inset-0 bg-slate-900/35"
                      onClick={() => toggleRightRail(false)}
                    />
                    <div className="relative z-10 w-[86vw] max-w-[300px] h-full p-2.5 flex flex-col">
                      <div className="flex-1 min-h-0 flex flex-col [&>aside]:flex-1 [&>aside]:max-h-full">
                        {pendingSidebarNode}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      ) : (
        /* 6B. FLAT LIST VIEW (Optional Flat View for Online Plan) */
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2 w-8">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="เลือกทุกรายการ"
                      className="w-4 h-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-2">
                    {isSalesPlanMode ? 'เลขออเดอร์ / ทีมเซลล์' : 'เลขออเดอร์'}
                  </th>
                  <th className="py-2.5 px-2">
                    {isSalesPlanMode ? 'เลือกรอบจัดส่ง (4 เที่ยว)' : 'โซน / สายแนะนำ'}
                  </th>
                  <th className="py-2.5 px-2">ผู้รับ / ที่อยู่</th>
                  <th className="py-2.5 px-2">สินค้า</th>
                  <th className="py-2.5 px-2 text-right">แพค</th>
                  {!isSalesPlanMode && <th className="py-2.5 px-2">SLA</th>}
                  <th className="py-2.5 pl-2 pr-4 text-right">
                    {isSalesPlanMode ? 'จัดลงเที่ยว' : 'จัดลงรถ'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleOrders.map((ord) => {
                  const isChecked = selectedOrderKeys.has(ord.orderGroupKey);
                  const isUrgentRow = ord.sla.isOverdue || ord.sla.priority === 'critical';
                  const isCarryoverRow = ord.carryoverMeta.isCarryover;
                  const deferRound = isCarryoverRow ? Math.max(1, ord.carryoverMeta.round) : 0;
                  const deferReasonText =
                    ord.carryoverMeta.reason || ord.carryoverMeta.deferredReason || '';
                  const suggestedZone = getZoneForPostal(ord.postalCode);
                  const chosenSalesRound = getSalesRoundForOrder(ord);
                  const { inlineLabel, tooltip } = resolveProductDisplay(ord);
                  const compactAddr = compactThaiAddress(ord.address, ord.city, ord.postalCode);

                  return (
                    <tr
                      key={ord.orderGroupKey}
                      className={`transition-colors ${
                        isChecked
                          ? 'bg-blue-50/50'
                          : isUrgentRow || ord.carryoverMeta.isRepeated
                          ? 'bg-rose-50/40 hover:bg-rose-50/70'
                          : isCarryoverRow
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-2 pl-4 pr-2 align-middle">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOrder(ord.orderGroupKey)}
                          aria-label={`เลือกออเดอร์ ${ord.orderNumber}`}
                          className="w-4 h-4 rounded border-slate-300 text-[#1D4ED8] focus:ring-blue-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        {onOpenOrderDetail ? (
                          <button
                            type="button"
                            onClick={() => onOpenOrderDetail(ord)}
                            title="คลิกเพื่อดูรายละเอียดออเดอร์"
                            className={`font-mono font-bold hover:underline underline-offset-2 tabular-nums text-left cursor-pointer ${
                              isSalesPlanMode
                                ? 'text-[#0F766E] hover:text-teal-800 decoration-teal-400'
                                : 'text-[#1D4ED8] hover:text-blue-800 decoration-blue-400'
                            }`}
                          >
                            {ord.orderNumber}
                          </button>
                        ) : (
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {ord.orderNumber}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span>{ord.platform || '-'}</span>
                          {renderOrderTaxBadge(ord)}
                        </div>
                        {isCarryoverRow && (
                          <div
                            className={`text-[11px] font-bold tabular-nums mt-0.5 max-w-[230px] truncate ${
                              deferRound >= 2 ? 'text-[#DC2626]' : 'text-[#D97706]'
                            }`}
                            title={ord.carryoverMeta.detailLabel}
                          >
                            เลื่อนส่งรอบที่ {deferRound}
                            {ord.carryoverMeta.fromDateLabel
                              ? ` · จาก ${ord.carryoverMeta.fromDateLabel}`
                              : ''}
                            {deferReasonText ? ` · ${deferReasonText}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 min-w-[175px] max-w-[230px]">
                        {isSalesPlanMode ? (
                          <select
                            value={chosenSalesRound}
                            onChange={(e) =>
                              setSalesOrderRoundOverrides((prev) => ({
                                ...prev,
                                [ord.orderGroupKey]: e.target.value as SalesDeliveryRoundName,
                              }))
                            }
                            aria-label={`เลือกรอบจัดส่งสำหรับ ${ord.orderNumber}`}
                            className="h-7 w-full px-2 text-[11px] font-semibold bg-teal-50/60 border border-teal-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#0F766E] cursor-pointer"
                          >
                            {SALES_DELIVERY_ROUNDS.map((roundName) => (
                              <option key={roundName} value={roundName}>
                                {roundName}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <>
                            <div className="font-semibold text-slate-800 truncate">{suggestedZone}</div>
                            <div className="text-[11px] font-mono text-[#1D4ED8] tabular-nums inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3" />
                              <span>{ord.postalCode}</span>
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-2 px-2 min-w-[180px] max-w-[280px]">
                        <div className="font-semibold text-slate-800 truncate">
                          {ord.recipientName || '-'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate" title={ord.address}>
                          {compactAddr || '-'}
                        </div>
                      </td>
                      <td className="py-2 px-2 min-w-[130px] max-w-[200px]">
                        <div className="text-slate-700 font-medium truncate" title={tooltip}>
                          {inlineLabel}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          isSalesPlanMode && ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS
                            ? 'text-amber-700'
                            : 'text-[#1D4ED8]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1">
                          <Package className="w-3 h-3 text-slate-400" />
                          {ord.totalPacks}
                        </span>
                        {isSalesPlanMode && ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS && (
                          <div className="text-[10px] font-sans font-bold text-amber-700">
                            เตือน: เกิน {SALES_TRUCK_SPLIT_THRESHOLD_PACKS} แพค
                          </div>
                        )}
                      </td>
                      {!isSalesPlanMode && (
                        <td className="py-2 px-2 whitespace-nowrap tabular-nums">
                          <span className={`text-[11px] ${getSlaTextClasses(ord.sla.priority)}`}>
                            {ord.sla.shortLabel || '-'}
                          </span>
                        </td>
                      )}
                      <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isSalesPlanMode && onTransferOrderToPiggyback && (
                            <button
                              type="button"
                              disabled={isMatching || isTransferringOrderKey !== null}
                              onClick={() => void onTransferOrderToPiggyback(ord)}
                              title="ย้ายออเดอร์นี้ไปคิวรอจัดงาน (แผนจัดส่งออนไลน์)"
                              className="h-7 px-2 rounded-lg bg-white hover:bg-cyan-50 text-cyan-700 border border-slate-200 hover:border-cyan-300 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              {isTransferringOrderKey === ord.orderGroupKey ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <ArrowLeftRight className="w-3 h-3" />
                              )}
                              <span>ย้ายไปรอจัดงาน</span>
                            </button>
                          )}
                          {isSalesPlanMode && ord.totalPacks > SALES_TRUCK_SPLIT_THRESHOLD_PACKS && onSplitSalesOrder && (
                            <button
                              type="button"
                              disabled={isMatching}
                              onClick={() => onSplitSalesOrder(ord)}
                              title={`แตกรถออกเป็น ${Math.ceil(ord.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS)} คัน (ไม่บังคับ)`}
                              className="h-7 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <GitBranch className="w-3 h-3" />
                              <span>
                                แตกรถ (
                                {Math.ceil(ord.totalPacks / SALES_TRUCK_SPLIT_THRESHOLD_PACKS)})
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isMatching || isTransferringOrderKey !== null}
                            onClick={() =>
                              void onMatchOrdersToTrucks([ord], {
                                overrideTargetRoute: isSalesPlanMode ? chosenSalesRound : undefined,
                                label: isSalesPlanMode
                                  ? `${chosenSalesRound} · ${ord.orderNumber}`
                                  : `ออเดอร์ ${ord.orderNumber}`,
                              })
                            }
                            className={`h-7 px-2.5 rounded-lg bg-white border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                              isSalesPlanMode
                                ? 'hover:bg-teal-50 text-[#0F766E] border-teal-200 hover:border-teal-400'
                                : 'hover:bg-blue-50 text-[#1D4ED8] border-slate-200 hover:border-blue-300'
                            }`}
                          >
                            {isSalesPlanMode ? 'จัดลงรอบ' : 'จับคู่ลงรถ'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
