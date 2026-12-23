import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  Filter,
  Image as ImageIcon,
  Layers,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Navigation,
  PanelRightClose,
  PanelRightOpen,
  Phone,
  RefreshCw,
  Route as RouteIcon,
  Search,
  ShoppingBag,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { Customer, DailyRouteSchedule, Route, StaffUser } from '../types';
import {
  getDataScope,
  getScopedTeamMembers,
  hasPermission,
  isUserInTeam,
} from '../services/permissions';
import {
  doesCustomerMatchRouteById,
  doesRouteBelongToSales,
  doesRouteBelongToUser,
  getEffectiveRoutesForDate,
  getTodayDateIso,
  getTodayThaiDay,
  isCustomerBelongingToUser,
} from '../utils/callPlanUtils';
import {
  buildGoogleMapsNavigationHref,
  extractCustomerCoords,
  isValidGeoCoords,
  sanitizeSafeHttpUrl,
} from '../utils/geoUtils';
import { getDriveImageDisplayUrl } from '../services/googleDrive';
import { toTelHref } from '../utils/phoneUtils';
import { escapeHtml } from '../utils/commonHelpers';

type MapTileStyle = 'osm' | 'carto_light' | 'satellite';

const TILE_STORAGE_KEY = 'iora_customer_map_tile_v2';
const SHORT_URL_CACHE_STORAGE_KEY = 'iora_customer_map_shorturl_cache_v1';
const UNASSIGNED_ROUTE_KEY = '__unassigned__';
const DEFAULT_MAP_CENTER: [number, number] = [13.6319965, 100.6026683];

const MAP_TILE_LAYERS: Record<
  MapTileStyle,
  { label: string; url: string; attribution: string; maxZoom: number }
> = {
  osm: {
    label: 'แผนที่ถนน',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap',
    maxZoom: 19,
  },
  carto_light: {
    label: 'โทนสว่าง',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxZoom: 19,
  },
  satellite: {
    label: 'ดาวเทียม',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    maxZoom: 19,
  },
};

// High-contrast 12-color categorical palette for distinguishing multiple delivery routes clearly
const ROUTE_HEX_PALETTE = [
  '#1D5297', // Executive Action Navy
  '#059669', // Emerald
  '#D97706', // Amber
  '#7C3AED', // Violet
  '#DC2626', // Crimson
  '#0891B2', // Cyan
  '#DB2777', // Pink
  '#4F46E5', // Indigo
  '#EA580C', // Orange
  '#0D9488', // Teal
  '#65A30D', // Lime
  '#9333EA', // Purple
];

const UNASSIGNED_COLOR = '#64748B';

interface ShortUrlCacheEntry {
  found: boolean;
  lat?: number;
  lng?: number;
  ts: number;
}

interface ResolvedCustomerItem {
  customer: Customer;
  key: string;
  routeKey: string;
  routeLabel: string;
  routeColor: string;
  salespersonLabel: string;
  coords: { lat: number; lng: number } | null;
  hasShortLinkPending: boolean;
  navHref: string;
  photos: string[];
}

interface PinCluster {
  id: string;
  lat: number;
  lng: number;
  items: ResolvedCustomerItem[];
  dominantColor: string;
  isMultiRoute: boolean;
}

export interface CustomerMapViewProps {
  customers: Customer[];
  routes: Route[];
  dailySchedules?: Record<string, DailyRouteSchedule>;
  staffList?: StaffUser[];
  currentUser: StaffUser;
  onOpenOrderForCustomer: (customer: Customer) => void;
  onNavigateToCheckIn?: (customer: Customer) => void;
  onRefreshCustomers?: () => Promise<void>;
  onManageRoutes?: () => void;
  isDarkMode?: boolean;
}

function getCustomerStableKey(customer: Customer, idx: number): string {
  if (customer.id && String(customer.id).trim()) return String(customer.id).trim();
  return `${customer.customerCode || ''}::${customer.name || ''}::${customer.phone || ''}::${idx}`;
}

function isResolvableGoogleShortUrl(rawUrl?: string | null): boolean {
  const safe = sanitizeSafeHttpUrl(rawUrl);
  if (!safe) return false;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return (
      host === 'maps.app.goo.gl' ||
      host === 'goo.gl' ||
      host === 'g.co' ||
      host === 'maps.google.com' ||
      host === 'maps.google.co.th' ||
      host === 'www.google.com' ||
      host === 'www.google.co.th'
    );
  } catch {
    return false;
  }
}

function resolveRouteHexColor(route: Route | undefined, fallbackKey: string): string {
  const raw = String(route?.color || '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw)) {
    return raw;
  }
  if (fallbackKey === UNASSIGNED_ROUTE_KEY) return UNASSIGNED_COLOR;
  let hash = 0;
  for (let i = 0; i < fallbackKey.length; i++) {
    hash = fallbackKey.charCodeAt(i) + ((hash << 5) - hash);
  }
  return ROUTE_HEX_PALETTE[Math.abs(hash) % ROUTE_HEX_PALETTE.length];
}

function loadShortUrlCache(): Record<string, ShortUrlCacheEntry> {
  try {
    const raw = localStorage.getItem(SHORT_URL_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const maxAge = 30 * 24 * 60 * 60 * 1000;
    const cleaned: Record<string, ShortUrlCacheEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const entry = v as ShortUrlCacheEntry;
      if (entry && typeof entry.ts === 'number' && now - entry.ts < maxAge) {
        cleaned[k] = entry;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function saveShortUrlCache(cache: Record<string, ShortUrlCacheEntry>) {
  try {
    const entries = Object.entries(cache);
    const trimmed = entries.length > 1500 ? Object.fromEntries(entries.slice(-1500)) : cache;
    localStorage.setItem(SHORT_URL_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
}

function buildPinSvgHtml(color: string, isSelected: boolean, labelShort?: string): string {
  const safeColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : '#1D5297';
  const size = isSelected ? 34 : 26;
  const ring = isSelected
    ? `<div style="position:absolute;inset:-6px;border-radius:9999px;border:2.5px solid #C98A2E;background:rgba(201,138,46,0.18);"></div>`
    : '';
  const tagHtml =
    isSelected && labelShort
      ? `<div style="position:absolute;left:50%;bottom:calc(100% + 5px);transform:translateX(-50%);white-space:nowrap;max-width:170px;overflow:hidden;text-overflow:ellipsis;background:#0F2747;color:#FFFFFF;font-size:11px;font-weight:600;padding:3px 8px;border-radius:8px;box-shadow:0 4px 12px rgba(15,39,71,0.28);border:1px solid rgba(255,255,255,0.18);pointer-events:none;">${escapeHtml(labelShort)}</div>`
      : '';
  return `
    <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;cursor:pointer;">
      ${ring}
      ${tagHtml}
      <svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 4px rgba(15,39,71,0.34));">
        <path d="M16 2C9.925 2 5 6.925 5 13C5 20.8 14.3 29.2 15.3 30.05C15.7 30.39 16.3 30.39 16.7 30.05C17.7 29.2 27 20.8 27 13C27 6.925 22.075 2 16 2Z" fill="${safeColor}" stroke="#FFFFFF" stroke-width="2.2"/>
        <circle cx="16" cy="12.5" r="4.3" fill="#FFFFFF"/>
      </svg>
    </div>
  `;
}

function buildClusterHtml(count: number, color: string, isMultiRoute: boolean): string {
  const safeColor = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : '#1D5297';
  const size = count >= 100 ? 44 : count >= 20 ? 40 : 35;
  const borderCol = isMultiRoute ? '#C98A2E' : '#FFFFFF';
  return `
    <div style="width:${size}px;height:${size}px;border-radius:9999px;background:${safeColor};color:#FFFFFF;border:2.5px solid ${borderCol};box-shadow:0 4px 12px rgba(15,39,71,0.32);display:flex;align-items:center;justify-content:center;font-family:'IBM Plex Mono',monospace;font-size:${count >= 100 ? 11 : 12}px;font-weight:700;cursor:pointer;font-variant-numeric:tabular-nums;">
      ${count}
    </div>
  `;
}

export const CustomerMapView: React.FC<CustomerMapViewProps> = ({
  customers,
  routes,
  dailySchedules = {},
  staffList = [],
  currentUser,
  onOpenOrderForCustomer,
  onNavigateToCheckIn,
  onRefreshCustomers,
  onManageRoutes,
  isDarkMode = false,
}) => {
  const todayIso = useMemo(() => getTodayDateIso(), []);
  const todayThai = useMemo(() => getTodayThaiDay(), []);

  const salesScope = getDataScope(currentUser, 'sales');
  const isTeamScope = salesScope === 'team';
  const canSelectSales = salesScope !== 'own';
  const canCreateOrder = hasPermission(currentUser, 'orders:create');
  const canCreateCheckIn = hasPermission(currentUser, 'checkin:create');

  const scopedTeamMembers = useMemo(() => {
    if (!isTeamScope || !currentUser) return [];
    return getScopedTeamMembers(currentUser, staffList, 'sales');
  }, [isTeamScope, currentUser, staffList]);

  // Scoped routes & customers consistent with CustomerManagementView
  const scopedRoutes = useMemo(() => {
    const filtered =
      salesScope === 'all'
        ? routes
        : isTeamScope
          ? routes.filter((r) =>
              scopedTeamMembers.some((member) => doesRouteBelongToUser(r, member))
            )
          : routes.filter((r) => doesRouteBelongToUser(r, currentUser));

    return [...filtered].sort((a, b) => {
      const idCmp = String(a.id || '').localeCompare(String(b.id || ''), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (idCmp !== 0) return idCmp;
      return String(a.name || '').localeCompare(String(b.name || ''), 'th');
    });
  }, [salesScope, isTeamScope, scopedTeamMembers, routes, currentUser]);

  const scopedCustomers = useMemo(() => {
    if (salesScope === 'all') return customers;
    if (!currentUser) return [];
    if (isTeamScope) {
      return customers.filter((c) =>
        scopedTeamMembers.some((member) =>
          isCustomerBelongingToUser(c, member, scopedRoutes, routes)
        )
      );
    }
    return customers.filter((c) =>
      isCustomerBelongingToUser(c, currentUser, scopedRoutes, routes)
    );
  }, [salesScope, isTeamScope, scopedTeamMembers, customers, currentUser, scopedRoutes, routes]);

  // Sales rep filter options
  const salesOptions = useMemo(() => {
    const names = new Set<string>();
    if (isTeamScope) {
      scopedTeamMembers.forEach((s) => s.name && names.add(s.name));
      scopedRoutes.forEach((r) => r.salesrepName && names.add(r.salesrepName));
      if (currentUser?.name) names.add(currentUser.name);
    } else {
      routes.forEach((r) => r.salesrepName && names.add(r.salesrepName));
      staffList.forEach((s) => s.name && isUserInTeam(s, 'sales') && names.add(s.name));
      scopedCustomers.forEach((c) => c.salespersonName && names.add(c.salespersonName));
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'th'));
  }, [isTeamScope, scopedTeamMembers, scopedRoutes, routes, staffList, scopedCustomers, currentUser]);

  // Filter States
  const [selectedSales, setSelectedSales] = useState<string>('all');
  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<string> | null>(null); // null = all available routes selected
  const [todayOnlyMode, setTodayOnlyMode] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sidebarTab, setSidebarTab] = useState<'filters' | 'stores'>('filters');
  const [isDesktopPanelOpen, setIsDesktopPanelOpen] = useState<boolean>(true);
  const [mobilePanelMode, setMobilePanelMode] = useState<'map' | 'panel'>('map');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [showMissingModal, setShowMissingModal] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string | null>(null);
  const [viewingGallery, setViewingGallery] = useState<{
    storeName: string;
    photos: string[];
    index: number;
  } | null>(null);

  // Tile & GPS state
  const [tileStyle, setTileStyle] = useState<MapTileStyle>(() => {
    try {
      const saved = localStorage.getItem(TILE_STORAGE_KEY) as MapTileStyle | null;
      if (saved && MAP_TILE_LAYERS[saved]) return saved;
    } catch {
      // ignore
    }
    return 'osm';
  });
  const [myGpsPos, setMyGpsPos] = useState<{ lat: number; lng: number } | null>(null);
  const [isLocatingMe, setIsLocatingMe] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Short-URL resolution cache & background progress
  const [shortUrlCache, setShortUrlCache] = useState<Record<string, ShortUrlCacheEntry>>(() =>
    loadShortUrlCache()
  );
  const [resolvingShortLinksCount, setResolvingShortLinksCount] = useState<number>(0);
  const inFlightUrlsRef = useRef<Set<string>>(new Set());

  // Map refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const myGpsLayerRef = useRef<L.LayerGroup | null>(null);
  const [mapZoom, setMapZoom] = useState<number>(11);
  const hasAutoFittedInitialRef = useRef<boolean>(false);

  const effectiveSelectedSales = canSelectSales ? selectedSales : 'all';

  // Routes available for the selected salesperson
  const availableRoutesForSales = useMemo(() => {
    if (!effectiveSelectedSales || effectiveSelectedSales === 'all') {
      return scopedRoutes;
    }
    return scopedRoutes.filter((r) => doesRouteBelongToSales(r, effectiveSelectedSales));
  }, [scopedRoutes, effectiveSelectedSales]);

  // Today's scheduled routes via ปฏิทินแผนวิ่งสาย
  const todayScheduledRoutes = useMemo(() => {
    return getEffectiveRoutesForDate({
      dateStr: todayIso,
      dailySchedules,
      routes: availableRoutesForSales,
      selectedSales: effectiveSelectedSales,
    });
  }, [todayIso, dailySchedules, availableRoutesForSales, effectiveSelectedSales]);

  const todayScheduledRouteIdSet = useMemo(
    () => new Set(todayScheduledRoutes.map((r) => String(r.id))),
    [todayScheduledRoutes]
  );

  // Map route id / name -> Route metadata with resolved hex color
  const routeLookup = useMemo(() => {
    const byId = new Map<string, { route: Route; color: string }>();
    const byName = new Map<string, { route: Route; color: string }>();
    routes.forEach((r) => {
      const key = String(r.id || r.name || '');
      const color = resolveRouteHexColor(r, key);
      if (r.id) byId.set(String(r.id).trim().toLowerCase(), { route: r, color });
      if (r.name) byName.set(String(r.name).trim().toLowerCase(), { route: r, color });
    });
    return { byId, byName };
  }, [routes]);

  // Enrich every scoped customer with route color, coordinates (direct or cached short link), navHref & photos
  const resolvedAllCustomers = useMemo<ResolvedCustomerItem[]>(() => {
    return scopedCustomers.map((customer, idx) => {
      const key = getCustomerStableKey(customer, idx);

      // Find matching Route object
      let matchedRouteEntry: { route: Route; color: string } | undefined;
      if (customer.routeId) {
        matchedRouteEntry = routeLookup.byId.get(String(customer.routeId).trim().toLowerCase());
      }
      if (!matchedRouteEntry && customer.routeName) {
        const rn = String(customer.routeName).trim().toLowerCase();
        matchedRouteEntry = routeLookup.byId.get(rn) || routeLookup.byName.get(rn);
      }
      if (!matchedRouteEntry) {
        const found = routes.find((r) => doesCustomerMatchRouteById(customer, r.id, routes));
        if (found) {
          matchedRouteEntry =
            routeLookup.byId.get(String(found.id).trim().toLowerCase()) || {
              route: found,
              color: resolveRouteHexColor(found, String(found.id || found.name)),
            };
        }
      }

      const routeKey = matchedRouteEntry
        ? String(matchedRouteEntry.route.id)
        : customer.routeName && customer.routeName.trim()
          ? `custom::${customer.routeName.trim()}`
          : UNASSIGNED_ROUTE_KEY;

      const routeLabel = matchedRouteEntry
        ? matchedRouteEntry.route.name || matchedRouteEntry.route.id
        : customer.routeName && customer.routeName.trim()
          ? customer.routeName.trim()
          : 'ยังไม่ระบุสาย';

      const routeColor = matchedRouteEntry
        ? matchedRouteEntry.color
        : resolveRouteHexColor(undefined, routeKey);

      const salespersonLabel =
        String(customer.salespersonName || '').trim() ||
        String(matchedRouteEntry?.route.salesrepName || '').trim() ||
        'ไม่ระบุเซลล์';

      // Extract coordinates: 1) direct lat/lng or full Google Maps URL, 2) short-link cache
      let coords = extractCustomerCoords(customer);
      let hasShortLinkPending = false;
      const safeMapsUrl = sanitizeSafeHttpUrl(customer.mapsUrl);

      if (!coords && safeMapsUrl && isResolvableGoogleShortUrl(safeMapsUrl)) {
        const cached = shortUrlCache[safeMapsUrl];
        if (cached) {
          if (cached.found && isValidGeoCoords(cached.lat, cached.lng)) {
            coords = { lat: cached.lat!, lng: cached.lng! };
          }
        } else {
          hasShortLinkPending = true;
        }
      }

      const navHref = buildGoogleMapsNavigationHref(
        coords?.lat ?? customer.latitude,
        coords?.lng ?? customer.longitude,
        customer.mapsUrl
      );

      const photos = (customer.photoUrls || [])
        .map((url) => getDriveImageDisplayUrl(url))
        .filter(Boolean);

      return {
        customer,
        key,
        routeKey,
        routeLabel,
        routeColor,
        salespersonLabel,
        coords,
        hasShortLinkPending,
        navHref,
        photos,
      };
    });
  }, [scopedCustomers, routeLookup, routes, shortUrlCache]);

  // Filter customers by selected salesperson first (used to compute route filter counts)
  const customersForSelectedSales = useMemo(() => {
    if (!effectiveSelectedSales || effectiveSelectedSales === 'all') {
      return resolvedAllCustomers;
    }
    const target = effectiveSelectedSales.trim().toLowerCase();
    const salesRouteIds = new Set(availableRoutesForSales.map((r) => String(r.id)));
    return resolvedAllCustomers.filter((item) => {
      if (salesRouteIds.has(item.routeKey)) return true;
      if (item.salespersonLabel.trim().toLowerCase() === target) return true;
      return false;
    });
  }, [resolvedAllCustomers, effectiveSelectedSales, availableRoutesForSales]);

  // Build route filter items with counts (pinned / total)
  const routeFilterItems = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        color: string;
        salesrepName?: string;
        totalCount: number;
        pinnedCount: number;
        isToday: boolean;
      }
    >();

    // Seed with all available configured routes for selected salesperson
    availableRoutesForSales.forEach((r) => {
      const k = String(r.id);
      map.set(k, {
        key: k,
        label: r.name || r.id,
        color: resolveRouteHexColor(r, k),
        salesrepName: r.salesrepName,
        totalCount: 0,
        pinnedCount: 0,
        isToday: todayScheduledRouteIdSet.has(k),
      });
    });

    // Aggregate counts from customersForSelectedSales
    customersForSelectedSales.forEach((item) => {
      const existing = map.get(item.routeKey);
      if (existing) {
        existing.totalCount += 1;
        if (item.coords) existing.pinnedCount += 1;
      } else {
        map.set(item.routeKey, {
          key: item.routeKey,
          label: item.routeLabel,
          color: item.routeColor,
          salesrepName:
            item.salespersonLabel !== 'ไม่ระบุเซลล์' ? item.salespersonLabel : undefined,
          totalCount: 1,
          pinnedCount: item.coords ? 1 : 0,
          isToday: todayScheduledRouteIdSet.has(item.routeKey),
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.key === UNASSIGNED_ROUTE_KEY) return 1;
      if (b.key === UNASSIGNED_ROUTE_KEY) return -1;
      if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
      return a.label.localeCompare(b.label, 'th', { numeric: true });
    });
  }, [availableRoutesForSales, customersForSelectedSales, todayScheduledRouteIdSet]);

  // Active route keys currently checked
  const activeRouteKeySet = useMemo(() => {
    if (todayOnlyMode) {
      return todayScheduledRouteIdSet;
    }
    if (selectedRouteIds === null) {
      return new Set(routeFilterItems.map((r) => r.key));
    }
    return selectedRouteIds;
  }, [todayOnlyMode, todayScheduledRouteIdSet, selectedRouteIds, routeFilterItems]);

  // Apply multi-route selection + search query
  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customersForSelectedSales.filter((item) => {
      if (!activeRouteKeySet.has(item.routeKey)) return false;
      if (!q) return true;
      const c = item.customer;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.customerCode || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q) ||
        String(c.address || '').toLowerCase().includes(q) ||
        String(c.locationArea || '').toLowerCase().includes(q) ||
        item.routeLabel.toLowerCase().includes(q) ||
        item.salespersonLabel.toLowerCase().includes(q)
      );
    });
  }, [customersForSelectedSales, activeRouteKeySet, searchQuery]);

  const pinnedCustomers = useMemo(
    () => filteredCustomers.filter((item) => item.coords !== null),
    [filteredCustomers]
  );

  const missingCoordsCustomers = useMemo(
    () => filteredCustomers.filter((item) => item.coords === null),
    [filteredCustomers]
  );

  const selectedCustomerItem = useMemo(
    () =>
      selectedCustomerKey
        ? resolvedAllCustomers.find((item) => item.key === selectedCustomerKey) || null
        : null,
    [selectedCustomerKey, resolvedAllCustomers]
  );

  // Active legend routes (only routes with >= 1 pinned store currently visible)
  const activeLegendRoutes = useMemo(() => {
    const counts = new Map<string, { key: string; label: string; color: string; count: number }>();
    pinnedCustomers.forEach((item) => {
      const existing = counts.get(item.routeKey);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(item.routeKey, {
          key: item.routeKey,
          label: item.routeLabel,
          color: item.routeColor,
          count: 1,
        });
      }
    });
    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [pinnedCustomers]);

  // Background progressive resolver for Google Maps short links (maps.app.goo.gl / goo.gl)
  useEffect(() => {
    const pendingUrls: string[] = Array.from(
      new Set<string>(
        filteredCustomers
          .filter((item) => item.hasShortLinkPending)
          .map((item) => sanitizeSafeHttpUrl(item.customer.mapsUrl))
          .filter((url): url is string => Boolean(url && !inFlightUrlsRef.current.has(url)))
      )
    );

    if (pendingUrls.length === 0) return;

    let cancelled = false;
    const batch = pendingUrls.slice(0, 30);
    batch.forEach((u) => inFlightUrlsRef.current.add(u));
    setResolvingShortLinksCount((prev) => prev + batch.length);

    (async () => {
      try {
        const res = await fetch('/api/maps?action=resolve-short-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: batch }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled || !data?.results || typeof data.results !== 'object') return;

        const now = Date.now();
        setShortUrlCache((prev) => {
          const next = { ...prev };
          for (const url of batch) {
            const hit = data.results[url];
            if (hit && hit.found && isValidGeoCoords(hit.lat, hit.lng)) {
              next[url] = { found: true, lat: hit.lat, lng: hit.lng, ts: now };
            } else {
              next[url] = { found: false, ts: now };
            }
          }
          saveShortUrlCache(next);
          return next;
        });
      } catch {
        // Silent failure: keep UI responsive even offline
      } finally {
        batch.forEach((u) => inFlightUrlsRef.current.delete(u));
        if (!cancelled) {
          setResolvingShortLinksCount((prev) => Math.max(0, prev - batch.length));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filteredCustomers]);

  // Reset route selection when salesperson changes so all routes of the newly selected rep show immediately
  const handleSalesChange = (nextSales: string) => {
    setSelectedSales(nextSales);
    setTodayOnlyMode(false);
    setSelectedRouteIds(null);
    setSelectedCustomerKey(null);
    hasAutoFittedInitialRef.current = false;
  };

  const handleToggleRoute = (routeKey: string) => {
    setTodayOnlyMode(false);
    setSelectedRouteIds((prev) => {
      const base =
        prev === null ? new Set(routeFilterItems.map((r) => r.key)) : new Set(prev);
      if (base.has(routeKey)) {
        base.delete(routeKey);
      } else {
        base.add(routeKey);
      }
      return base;
    });
  };

  const handleSelectAllRoutes = () => {
    setTodayOnlyMode(false);
    setSelectedRouteIds(null);
  };

  const handleClearRoutes = () => {
    setTodayOnlyMode(false);
    setSelectedRouteIds(new Set());
    setSelectedCustomerKey(null);
  };

  const handleToggleTodayMode = () => {
    setTodayOnlyMode((prev) => {
      const next = !prev;
      if (next) {
        setSelectedRouteIds(null);
      }
      return next;
    });
    hasAutoFittedInitialRef.current = false;
  };

  const handleChangeTileStyle = (style: MapTileStyle) => {
    setTileStyle(style);
    try {
      localStorage.setItem(TILE_STORAGE_KEY, style);
    } catch {
      // ignore
    }
  };

  const handleFitBounds = useCallback(
    (itemsToFit?: ResolvedCustomerItem[]) => {
      const map = mapInstanceRef.current;
      if (!map) return;
      const list = (itemsToFit || pinnedCustomers).filter((i) => i.coords);
      if (list.length === 0) return;

      if (list.length === 1) {
        const pt = list[0].coords!;
        map.flyTo([pt.lat, pt.lng], 15, { duration: 0.55 });
        return;
      }

      const bounds = L.latLngBounds(list.map((i) => [i.coords!.lat, i.coords!.lng] as [number, number]));
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16, animate: true });
      }
    },
    [pinnedCustomers]
  );

  const handleFocusCustomer = useCallback((item: ResolvedCustomerItem) => {
    setSelectedCustomerKey(item.key);
    setMobilePanelMode('map');
    if (item.coords && mapInstanceRef.current) {
      mapInstanceRef.current.flyTo(
        [item.coords.lat, item.coords.lng],
        Math.max(mapInstanceRef.current.getZoom(), 15),
        { duration: 0.5 }
      );
    }
  }, []);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setGpsError('เบราว์เซอร์ไม่รองรับการระบุตำแหน่ง GPS');
      return;
    }
    setIsLocatingMe(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setMyGpsPos({ lat, lng });
        setIsLocatingMe(false);
        if (mapInstanceRef.current) {
          mapInstanceRef.current.flyTo([lat, lng], 14, { duration: 0.6 });
        }
      },
      () => {
        setIsLocatingMe(false);
        setGpsError('ไม่สามารถดึงตำแหน่งปัจจุบันได้ กรุณาอนุญาตสิทธิ์ GPS');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleRefresh = async () => {
    if (!onRefreshCustomers || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshCustomers();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCopyText = (text: string, id: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  // Initialize Leaflet Map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    const map = L.map(container, {
      center: DEFAULT_MAP_CENTER,
      zoom: 11,
      zoomControl: false,
      preferCanvas: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const tileCfg = MAP_TILE_LAYERS[tileStyle] || MAP_TILE_LAYERS.osm;
    tileLayerRef.current = L.tileLayer(tileCfg.url, {
      attribution: tileCfg.attribution,
      maxZoom: tileCfg.maxZoom,
    }).addTo(map);

    markersLayerRef.current = L.layerGroup().addTo(map);
    myGpsLayerRef.current = L.layerGroup().addTo(map);

    map.on('zoomend', () => {
      setMapZoom(map.getZoom());
    });

    map.on('click', () => {
      setSelectedCustomerKey(null);
    });

    mapInstanceRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      myGpsLayerRef.current = null;
    };
  }, []);

  // Invalidate map size when desktop panel collapses/expands or mobile switches back to map
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapInstanceRef.current?.invalidateSize({ animate: false });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [isDesktopPanelOpen, mobilePanelMode]);

  // Swap tile layer when user changes tileStyle
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = MAP_TILE_LAYERS[tileStyle] || MAP_TILE_LAYERS.osm;
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(map);
  }, [tileStyle]);

  // Render My GPS Location marker
  useEffect(() => {
    const layer = myGpsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!myGpsPos) return;

    L.circle([myGpsPos.lat, myGpsPos.lng], {
      radius: 120,
      color: '#1D5297',
      weight: 1.5,
      fillColor: '#3B82F6',
      fillOpacity: 0.14,
    }).addTo(layer);

    L.marker([myGpsPos.lat, myGpsPos.lng], {
      zIndexOffset: 1200,
      icon: L.divIcon({
        className: 'customer-map-gps-icon',
        html: `<div style="width:16px;height:16px;border-radius:9999px;background:#1D5297;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(29,82,151,0.28);"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
    })
      .bindTooltip('ตำแหน่งปัจจุบันของคุณ', { direction: 'top', offset: [0, -10] })
      .addTo(layer);
  }, [myGpsPos]);

  // Auto-fit map bounds on first load with valid pins or after salesperson/today switch
  useEffect(() => {
    if (hasAutoFittedInitialRef.current) return;
    if (pinnedCustomers.length === 0 || !mapInstanceRef.current) return;
    hasAutoFittedInitialRef.current = true;
    handleFitBounds(pinnedCustomers);
  }, [pinnedCustomers, handleFitBounds]);

  // Smart screen-space clustering & marker rendering
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (pinnedCustomers.length === 0) return;

    // At zoom >= 15, render individual markers (with subtle micro-spiral if exact duplicate coords exist)
    const shouldCluster = mapZoom < 15 && pinnedCustomers.length > 25;

    if (!shouldCluster) {
      const coordBuckets = new Map<string, number>();

      pinnedCustomers.forEach((item) => {
        if (!item.coords) return;
        const coordKey = `${item.coords.lat.toFixed(5)},${item.coords.lng.toFixed(5)}`;
        const dupIdx = coordBuckets.get(coordKey) || 0;
        coordBuckets.set(coordKey, dupIdx + 1);

        // Apply tiny ~8m spiral offset only when multiple stores share exact same coordinates
        let lat = item.coords.lat;
        let lng = item.coords.lng;
        if (dupIdx > 0) {
          const angle = dupIdx * 1.15;
          const radius = 0.00008 * Math.ceil(dupIdx / 4);
          lat += Math.cos(angle) * radius;
          lng += Math.sin(angle) * radius;
        }

        const isSelected = item.key === selectedCustomerKey;
        const iconSize: [number, number] = isSelected ? [34, 34] : [26, 26];
        const iconAnchor: [number, number] = isSelected ? [17, 34] : [13, 26];

        const marker = L.marker([lat, lng], {
          zIndexOffset: isSelected ? 1000 : 100,
          icon: L.divIcon({
            className: 'customer-map-pin-icon',
            html: buildPinSvgHtml(item.routeColor, isSelected, item.customer.name),
            iconSize,
            iconAnchor,
          }),
        });

        marker.bindTooltip(
          `<div style="font-family:'Prompt',sans-serif;font-size:12px;line-height:1.35;">
            <div style="font-weight:700;color:#0F2747;">${escapeHtml(item.customer.name)}</div>
            <div style="font-size:11px;color:#475569;">${escapeHtml(item.routeLabel)} · ${escapeHtml(item.salespersonLabel)}</div>
          </div>`,
          { direction: 'top', offset: [0, isSelected ? -34 : -26], opacity: 0.96 }
        );

        marker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          setSelectedCustomerKey(item.key);
        });

        marker.addTo(layer);
      });
      return;
    }

    // Grid-based screen-space clustering for high performance with hundreds of stores
    const cellPx = 46;
    const grid = new Map<string, ResolvedCustomerItem[]>();

    pinnedCustomers.forEach((item) => {
      if (!item.coords) return;
      // Keep the actively selected store unclustered so it always stays highlighted & clickable
      if (item.key === selectedCustomerKey) {
        grid.set(`selected::${item.key}`, [item]);
        return;
      }
      const pt = map.project([item.coords.lat, item.coords.lng], mapZoom);
      const gx = Math.floor(pt.x / cellPx);
      const gy = Math.floor(pt.y / cellPx);
      const cellKey = `${gx}:${gy}`;
      const list = grid.get(cellKey);
      if (list) list.push(item);
      else grid.set(cellKey, [item]);
    });

    const clusters: PinCluster[] = [];
    grid.forEach((items, cellKey) => {
      let sumLat = 0;
      let sumLng = 0;
      const routeColorCounts = new Map<string, number>();
      const uniqueRoutes = new Set<string>();

      items.forEach((it) => {
        sumLat += it.coords!.lat;
        sumLng += it.coords!.lng;
        uniqueRoutes.add(it.routeKey);
        routeColorCounts.set(it.routeColor, (routeColorCounts.get(it.routeColor) || 0) + 1);
      });

      let dominantColor = '#1D5297';
      let maxCount = -1;
      routeColorCounts.forEach((cnt, col) => {
        if (cnt > maxCount) {
          maxCount = cnt;
          dominantColor = col;
        }
      });

      clusters.push({
        id: cellKey,
        lat: sumLat / items.length,
        lng: sumLng / items.length,
        items,
        dominantColor: uniqueRoutes.size > 1 ? '#12376A' : dominantColor,
        isMultiRoute: uniqueRoutes.size > 1,
      });
    });

    clusters.forEach((cluster) => {
      if (cluster.items.length === 1) {
        const item = cluster.items[0];
        const isSelected = item.key === selectedCustomerKey;
        const iconSize: [number, number] = isSelected ? [34, 34] : [26, 26];
        const iconAnchor: [number, number] = isSelected ? [17, 34] : [13, 26];

        const marker = L.marker([item.coords!.lat, item.coords!.lng], {
          zIndexOffset: isSelected ? 1000 : 100,
          icon: L.divIcon({
            className: 'customer-map-pin-icon',
            html: buildPinSvgHtml(item.routeColor, isSelected, item.customer.name),
            iconSize,
            iconAnchor,
          }),
        });

        marker.bindTooltip(
          `<div style="font-family:'Prompt',sans-serif;font-size:12px;line-height:1.35;">
            <div style="font-weight:700;color:#0F2747;">${escapeHtml(item.customer.name)}</div>
            <div style="font-size:11px;color:#475569;">${escapeHtml(item.routeLabel)} · ${escapeHtml(item.salespersonLabel)}</div>
          </div>`,
          { direction: 'top', offset: [0, isSelected ? -34 : -26], opacity: 0.96 }
        );

        marker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          setSelectedCustomerKey(item.key);
        });

        marker.addTo(layer);
        return;
      }

      const size = cluster.items.length >= 100 ? 44 : cluster.items.length >= 20 ? 40 : 35;
      const routeNamesPreview = Array.from(new Set(cluster.items.map((i) => i.routeLabel)))
        .slice(0, 3)
        .join(', ');
      const extraRouteCount = Math.max(
        0,
        new Set(cluster.items.map((i) => i.routeLabel)).size - 3
      );

      const clusterMarker = L.marker([cluster.lat, cluster.lng], {
        zIndexOffset: 200,
        icon: L.divIcon({
          className: 'customer-map-cluster-icon',
          html: buildClusterHtml(cluster.items.length, cluster.dominantColor, cluster.isMultiRoute),
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
      });

      clusterMarker.bindTooltip(
        `<div style="font-family:'Prompt',sans-serif;font-size:12px;line-height:1.35;">
          <div style="font-weight:700;color:#0F2747;">${cluster.items.length} ร้านค้าในบริเวณนี้</div>
          <div style="font-size:11px;color:#475569;">${escapeHtml(routeNamesPreview)}${extraRouteCount > 0 ? ` +${extraRouteCount} สาย` : ''}</div>
          <div style="font-size:10px;color:#1D5297;margin-top:2px;">คลิกเพื่อซูมดูรายร้าน</div>
        </div>`,
        { direction: 'top', offset: [0, -(size / 2 + 4)], opacity: 0.96 }
      );

      clusterMarker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        const bounds = L.latLngBounds(
          cluster.items.map((it) => [it.coords!.lat, it.coords!.lng] as [number, number])
        );
        if (bounds.isValid()) {
          const ne = bounds.getNorthEast();
          const sw = bounds.getSouthWest();
          if (Math.abs(ne.lat - sw.lat) < 0.0002 && Math.abs(ne.lng - sw.lng) < 0.0002) {
            map.flyTo([cluster.lat, cluster.lng], 16, { duration: 0.45 });
          } else {
            map.fitBounds(bounds, { padding: [55, 55], maxZoom: 16, animate: true });
          }
        }
      });

      clusterMarker.addTo(layer);
    });
  }, [pinnedCustomers, mapZoom, selectedCustomerKey]);

  // Keyboard Escape closes gallery lightbox or missing-coords modal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (viewingGallery) setViewingGallery(null);
        else if (showMissingModal) setShowMissingModal(false);
        else if (selectedCustomerKey) setSelectedCustomerKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingGallery, showMissingModal, selectedCustomerKey]);

  const selectedRoutesCount = useMemo(
    () => routeFilterItems.filter((r) => activeRouteKeySet.has(r.key)).length,
    [routeFilterItems, activeRouteKeySet]
  );

  // Filter + Store List Sidebar Panel (shared between Desktop left rail & Mobile toggle view)
  const renderFilterPanelContent = () => (
    <div className="flex flex-col h-full min-h-0 bg-white border border-slate-200/90 rounded-2xl shadow-[0_1px_2px_rgba(15,39,71,0.04),0_4px_12px_-4px_rgba(15,39,71,0.06)] overflow-hidden">
      {/* Panel Top Header */}
      <div className="px-4 py-3 border-b border-slate-200/80 bg-slate-50/70 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#12376A] text-white flex items-center justify-center shrink-0">
              <MapIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#0F2747] truncate">
                แผนที่ตำแหน่งลูกค้า
              </h2>
              <p className="text-[11px] text-slate-500 tabular-nums truncate">
                แสดงหมุด{' '}
                <strong className="text-[#1D5297] font-mono">
                  {pinnedCustomers.length.toLocaleString('th-TH')}
                </strong>{' '}
                / {filteredCustomers.length.toLocaleString('th-TH')} ร้าน
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onRefreshCustomers && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                title="รีเฟรชข้อมูลลูกค้า"
                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsDesktopPanelOpen(false)}
              title="ซ่อนแถบตัวกรอง"
              className="hidden lg:inline-flex p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition-colors cursor-pointer"
            >
              <PanelRightClose className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative mt-2.5">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาชื่อร้าน, รหัสลูกค้า, เบอร์โทร, พื้นที่..."
            className="w-full h-9 pl-8 pr-8 text-xs bg-white border border-slate-300 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#1D5297]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              aria-label="ล้างคำค้นหา"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Sales Rep Selector */}
        {canSelectSales && (
          <div className="mt-2.5">
            <label
              htmlFor="customer-map-sales-select"
              className="block text-[11px] font-semibold text-slate-600 mb-1"
            >
              เซลล์ผู้ดูแล
            </label>
            <div className="relative">
              <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="customer-map-sales-select"
                value={selectedSales}
                onChange={(e) => handleSalesChange(e.target.value)}
                className="w-full h-9 pl-8 pr-3 text-xs font-semibold bg-white border border-slate-300 rounded-xl text-slate-800 focus:outline-none focus:border-[#1D5297] cursor-pointer"
              >
                <option value="all">
                  เซลล์ทั้งหมด ({salesOptions.length} คน)
                </option>
                {salesOptions.map((sName) => (
                  <option key={sName} value={sName}>
                    {sName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Segmented Sub-Tab: Filters vs Store Roster */}
        <div className="mt-2.5 grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            type="button"
            onClick={() => setSidebarTab('filters')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              sidebarTab === 'filters'
                ? 'bg-white text-[#0F2747] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <RouteIcon className="w-3.5 h-3.5 shrink-0" />
            <span>สายวิ่ง ({selectedRoutesCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('stores')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              sidebarTab === 'stores'
                ? 'bg-white text-[#0F2747] shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5 shrink-0" />
            <span>รายชื่อร้าน ({filteredCustomers.length})</span>
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
        {sidebarTab === 'filters' ? (
          <>
            {/* Quick Route Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleTodayMode}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                  todayOnlyMode
                    ? 'bg-[#1D5297] text-white border-[#1D5297]'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
              >
                <Calendar className="w-3 h-3 shrink-0" />
                <span>
                  แผนวัน{todayThai} ({todayScheduledRoutes.length})
                </span>
              </button>
              <button
                type="button"
                onClick={handleSelectAllRoutes}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
              >
                เลือกทั้งหมด
              </button>
              <button
                type="button"
                onClick={handleClearRoutes}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 transition-colors cursor-pointer"
              >
                ล้าง
              </button>
            </div>

            {/* Multi-select Route Checkboxes */}
            {routeFilterItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                ไม่พบสายวิ่งในขอบเขตที่เลือก
              </div>
            ) : (
              <div className="space-y-1">
                {routeFilterItems.map((rt) => {
                  const isChecked = activeRouteKeySet.has(rt.key);
                  return (
                    <label
                      key={rt.key}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-xs transition-all cursor-pointer select-none ${
                        isChecked
                          ? 'bg-blue-50/55 border-[#1D5297]/30 text-[#0F2747]'
                          : 'bg-white border-slate-200/80 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleRoute(rt.key)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-[#1D5297] focus:ring-[#1D5297] shrink-0 cursor-pointer"
                        />
                        <span
                          className="w-3 h-3 rounded-full shrink-0 ring-2 ring-white shadow-2xs"
                          style={{ backgroundColor: rt.color }}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold truncate flex items-center gap-1.5">
                            <span className="truncate">{rt.label}</span>
                            {rt.isToday && (
                              <span className="text-[10px] font-bold text-[#C98A2E] shrink-0">
                                · วันนี้
                              </span>
                            )}
                          </div>
                          {rt.salesrepName && (
                            <div className="text-[10.5px] text-slate-500 truncate">
                              {rt.salesrepName}
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        className="text-[11px] font-mono tabular-nums shrink-0 text-slate-600"
                        title={`มีพิกัด ${rt.pinnedCount} จากทั้งหมด ${rt.totalCount} ร้าน`}
                      >
                        <strong className={rt.pinnedCount > 0 ? 'text-[#0F2747]' : 'text-slate-400'}>
                          {rt.pinnedCount}
                        </strong>
                        <span className="text-slate-400">/{rt.totalCount}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          /* Store Roster Tab */
          <div className="space-y-1.5">
            {filteredCustomers.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                ไม่พบร้านค้าตามเงื่อนไขที่เลือก
              </div>
            ) : (
              filteredCustomers.slice(0, 200).map((item) => {
                const isSelected = item.key === selectedCustomerKey;
                const hasPin = item.coords !== null;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleFocusCustomer(item)}
                    className={`w-full text-left px-3 py-2 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/75 border-[#1D5297] shadow-2xs'
                        : 'bg-white border-slate-200/80 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 mt-0.5"
                          style={{
                            backgroundColor: hasPin ? item.routeColor : '#CBD5E1',
                          }}
                        />
                        <span className="text-xs font-bold text-[#0F2747] truncate">
                          {item.customer.name}
                        </span>
                      </div>
                      {!hasPin && (
                        <span className="text-[10px] font-semibold text-amber-700 shrink-0">
                          ไม่มีพิกัด
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 pl-4 text-[11px] text-slate-500 truncate">
                      {item.routeLabel} · {item.salespersonLabel}
                      {item.customer.locationArea ? ` · ${item.customer.locationArea}` : ''}
                    </div>
                  </button>
                );
              })
            )}
            {filteredCustomers.length > 200 && (
              <p className="text-center text-[11px] text-slate-400 py-1.5">
                แสดง 200 รายการแรก — พิมพ์ค้นหาเพื่อเจาะจงร้านค้า
              </p>
            )}
          </div>
        )}
      </div>

      {/* Panel Footer: Missing Pin Inspector */}
      <div className="px-3.5 py-2.5 border-t border-slate-200/80 bg-slate-50/80 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setShowMissingModal(true)}
          disabled={missingCoordsCustomers.length === 0}
          className="text-[11px] font-semibold text-slate-600 hover:text-[#1D5297] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-default tabular-nums"
        >
          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>
            ยังไม่มีพิกัด{' '}
            <strong className="font-mono text-amber-700">
              {missingCoordsCustomers.length.toLocaleString('th-TH')}
            </strong>{' '}
            ร้าน
          </span>
        </button>

        {onManageRoutes && (
          <button
            type="button"
            onClick={onManageRoutes}
            className="text-[11px] font-semibold text-[#1D5297] hover:underline cursor-pointer shrink-0"
          >
            จัดการสายวิ่ง
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5 w-full max-w-full overflow-hidden">
      {/* Mobile Compact Switcher Bar */}
      <div className="flex lg:hidden items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 shrink-0 shadow-2xs">
        <div className="min-w-0">
          <div className="text-xs font-bold text-[#0F2747] truncate">
            หมุดลูกค้า{' '}
            <span className="font-mono text-[#1D5297] tabular-nums">
              {pinnedCustomers.length.toLocaleString('th-TH')}
            </span>{' '}
            ร้าน
            {selectedSales !== 'all' ? ` · ${selectedSales}` : ''}
          </div>
          <div className="text-[10.5px] text-slate-500 truncate tabular-nums">
            เลือกอยู่ {selectedRoutesCount} สาย · ไม่มีพิกัด {missingCoordsCustomers.length} ร้าน
          </div>
        </div>
        <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setMobilePanelMode('map')}
            className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
              mobilePanelMode === 'map'
                ? 'bg-white text-[#0F2747] shadow-2xs'
                : 'text-slate-600'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            <span>แผนที่</span>
          </button>
          <button
            type="button"
            onClick={() => setMobilePanelMode('panel')}
            className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
              mobilePanelMode === 'panel'
                ? 'bg-white text-[#0F2747] shadow-2xs'
                : 'text-slate-600'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>กรอง ({selectedRoutesCount})</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace (Center Map + Right Filter Sidebar on Desktop) */}
      <div className="flex-1 min-h-0 flex gap-3 relative overflow-hidden">
        {/* Mobile Full-Height Filter Panel */}
        {mobilePanelMode === 'panel' && (
          <div className="flex lg:hidden w-full h-full min-h-0 flex-col">
            {renderFilterPanelContent()}
          </div>
        )}

        {/* Interactive Map Canvas (Center) */}
        <div
          className={`${
            mobilePanelMode === 'panel' ? 'hidden lg:flex' : 'flex'
          } flex-1 min-w-0 min-h-0 relative rounded-2xl border border-slate-200/90 overflow-hidden bg-slate-100 shadow-[0_1px_2px_rgba(15,39,71,0.04),0_4px_12px_-4px_rgba(15,39,71,0.06)]`}
        >
          <div
            ref={mapContainerRef}
            className={`w-full h-full z-0 ${
              isDarkMode && tileStyle !== 'satellite' ? 'brightness-90 contrast-105' : ''
            }`}
          />

          {/* Top-Left Status Badges: Short-Link Resolving & GPS Error */}
          <div className="absolute top-3 left-3 z-[500] flex flex-wrap items-center gap-2 max-w-[calc(100%-10rem)] pointer-events-none">
            {resolvingShortLinksCount > 0 && (
              <div className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0F2747]/92 text-white text-[11px] font-medium shadow-md">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D99B3E]" />
                <span className="tabular-nums">
                  กำลังถอดพิกัดลิงก์แผนที่ ({resolvingShortLinksCount} ร้าน)...
                </span>
              </div>
            )}

            {gpsError && (
              <div className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-medium shadow-md">
                <span>{gpsError}</span>
                <button
                  type="button"
                  onClick={() => setGpsError(null)}
                  className="p-0.5 hover:bg-white/20 rounded cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {/* Top-Right Map Tools: Tile Style + Fit Bounds + My GPS */}
          <div className="absolute top-3 right-3 z-[500] flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
            <div className="inline-flex items-center p-0.5 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl shadow-md">
              {(Object.keys(MAP_TILE_LAYERS) as MapTileStyle[]).map((styleKey) => (
                <button
                  key={styleKey}
                  type="button"
                  onClick={() => handleChangeTileStyle(styleKey)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    tileStyle === styleKey
                      ? 'bg-[#12376A] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {MAP_TILE_LAYERS[styleKey].label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleFitBounds(pinnedCustomers)}
                disabled={pinnedCustomers.length === 0}
                title="ปรับมุมมองให้เห็นหมุดทั้งหมด"
                className="h-8 px-2.5 rounded-xl bg-white/95 hover:bg-white text-slate-700 border border-slate-200 shadow-md inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer disabled:opacity-45"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#1D5297]" />
                <span className="hidden sm:inline">พอดีหมุด</span>
              </button>

              <button
                type="button"
                onClick={handleLocateMe}
                disabled={isLocatingMe}
                title="แสดงตำแหน่งปัจจุบันของฉัน"
                className="h-8 px-2.5 rounded-xl bg-white/95 hover:bg-white text-slate-700 border border-slate-200 shadow-md inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {isLocatingMe ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1D5297]" />
                ) : (
                  <Crosshair className="w-3.5 h-3.5 text-[#1D5297]" />
                )}
                <span className="hidden sm:inline">ตำแหน่งฉัน</span>
              </button>

              {!isDesktopPanelOpen && (
                <button
                  type="button"
                  onClick={() => setIsDesktopPanelOpen(true)}
                  title="เปิดแถบตัวกรองด้านขวา"
                  className="hidden lg:inline-flex h-8 px-2.5 rounded-xl bg-[#12376A] hover:bg-[#0F2747] text-white border border-[#0C2952] shadow-md items-center gap-1.5 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <PanelRightOpen className="w-3.5 h-3.5 text-[#D99B3E]" />
                  <span>ตัวกรอง ({pinnedCustomers.length})</span>
                </button>
              )}
            </div>
          </div>

          {/* Empty State Overlay when no pins match */}
          {pinnedCustomers.length === 0 && resolvingShortLinksCount === 0 && (
            <div className="absolute inset-0 z-[450] pointer-events-none flex items-center justify-center p-4">
              <div className="pointer-events-auto bg-white/95 backdrop-blur-xs border border-slate-200 rounded-2xl shadow-lg px-5 py-4 max-w-sm text-center">
                <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-2">
                  <MapPin className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold text-[#0F2747]">
                  ไม่พบหมุดร้านค้าในเงื่อนไขที่เลือก
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {missingCoordsCustomers.length > 0
                    ? `มีร้านค้า ${missingCoordsCustomers.length} ร้านที่ตรงเงื่อนไข แต่ยังไม่มีพิกัดหรือลิงก์แผนที่`
                    : 'ลองเลือกสายวิ่งเพิ่มเติม หรือล้างคำค้นหาเพื่อแสดงร้านค้าทั้งหมด'}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  {missingCoordsCustomers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowMissingModal(true)}
                      className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold cursor-pointer hover:bg-amber-100"
                    >
                      ดูรายชื่อร้านที่ไม่มีพิกัด
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      handleSelectAllRoutes();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#1D5297] text-white text-xs font-semibold cursor-pointer hover:bg-[#12376A]"
                  >
                    แสดงทุกสายวิ่ง
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom-Left Compact Route Color Legend (Desktop, when no card covers it) */}
          {activeLegendRoutes.length > 0 && (
            <div className="hidden md:flex absolute bottom-3 left-3 z-[480] flex-col gap-1 max-w-[260px] max-h-[180px] overflow-y-auto bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl shadow-md px-3 py-2">
              <div className="text-[10.5px] font-bold text-slate-500 flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                <span>สีหมุดตามสายวิ่ง ({activeLegendRoutes.length})</span>
                <span className="font-mono text-[#1D5297] tabular-nums">
                  {pinnedCustomers.length} หมุด
                </span>
              </div>
              {activeLegendRoutes.slice(0, 12).map((rt) => (
                <button
                  key={rt.key}
                  type="button"
                  onClick={() =>
                    handleFitBounds(pinnedCustomers.filter((p) => p.routeKey === rt.key))
                  }
                  title="คลิกเพื่อซูมดูเฉพาะสายนี้"
                  className="flex items-center justify-between gap-2 text-left py-0.5 hover:bg-slate-50 rounded px-1 -mx-1 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: rt.color }}
                    />
                    <span className="text-[11px] font-medium text-slate-700 truncate">
                      {rt.label}
                    </span>
                  </span>
                  <span className="text-[10.5px] font-mono text-slate-500 tabular-nums shrink-0">
                    {rt.count}
                  </span>
                </button>
              ))}
              {activeLegendRoutes.length > 12 && (
                <div className="text-[10px] text-slate-400 pt-0.5">
                  และอีก {activeLegendRoutes.length - 12} สาย
                </div>
              )}
            </div>
          )}

          {/* Selected Store Detail Card (Floating inside Map Area — never overlaps Sidebar) */}
          {selectedCustomerItem && (
            <div className="absolute bottom-3 left-3 right-3 sm:left-auto sm:right-14 sm:w-[390px] z-[520] bg-white border border-slate-200 rounded-2xl shadow-[0_12px_32px_-8px_rgba(15,39,71,0.28)] overflow-hidden max-h-[68%] flex flex-col">
              {/* Top Route Color Accent Hairline */}
              <div
                className="h-1.5 w-full shrink-0"
                style={{ backgroundColor: selectedCustomerItem.routeColor }}
              />

              <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F2747]"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: selectedCustomerItem.routeColor }}
                        />
                        <span>{selectedCustomerItem.routeLabel}</span>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-[11px] font-medium text-slate-600">
                        {selectedCustomerItem.salespersonLabel}
                      </span>
                    </div>
                    <h3 className="text-sm sm:text-[15px] font-bold text-[#0F2747] leading-snug break-words">
                      {selectedCustomerItem.customer.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-slate-500">
                      {selectedCustomerItem.customer.customerCode && (
                        <span className="font-mono font-semibold text-slate-700">
                          {selectedCustomerItem.customer.customerCode}
                        </span>
                      )}
                      {selectedCustomerItem.customer.locationArea && (
                        <span>· เขต {selectedCustomerItem.customer.locationArea}</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedCustomerKey(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                    aria-label="ปิดรายละเอียดร้าน"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Store Photos Strip */}
                {selectedCustomerItem.photos.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                    {selectedCustomerItem.photos.map((photoUrl, pIdx) => (
                      <button
                        key={`${photoUrl}-${pIdx}`}
                        type="button"
                        onClick={() =>
                          setViewingGallery({
                            storeName: selectedCustomerItem.customer.name,
                            photos: selectedCustomerItem.photos,
                            index: pIdx,
                          })
                        }
                        className="relative w-16 h-16 rounded-xl overflow-hidden border border-slate-200 shrink-0 group cursor-pointer bg-slate-100"
                        title="คลิกดูรูปขนาดเต็ม"
                      >
                        <img
                          src={photoUrl}
                          alt={`รูปร้าน ${selectedCustomerItem.customer.name}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          loading="lazy"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Contact & Address */}
                <div className="space-y-1.5 text-xs text-slate-600 bg-slate-50/90 border border-slate-200/70 rounded-xl p-2.5">
                  {selectedCustomerItem.customer.phone && (
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={toTelHref(selectedCustomerItem.customer.phone)}
                        className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1D5297] hover:underline"
                      >
                        <Phone className="w-3.5 h-3.5 shrink-0" />
                        <span>{selectedCustomerItem.customer.phone}</span>
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            selectedCustomerItem.customer.phone,
                            `phone-${selectedCustomerItem.key}`
                          )
                        }
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
                        title="คัดลอกเบอร์โทร"
                      >
                        {copiedId === `phone-${selectedCustomerItem.key}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  )}

                  {selectedCustomerItem.customer.address && (
                    <div className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-slate-600">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="break-words">{selectedCustomerItem.customer.address}</span>
                    </div>
                  )}

                  {selectedCustomerItem.coords && (
                    <div className="text-[10.5px] font-mono text-slate-400 pl-5 tabular-nums">
                      {selectedCustomerItem.coords.lat.toFixed(6)},{' '}
                      {selectedCustomerItem.coords.lng.toFixed(6)}
                    </div>
                  )}
                </div>

                {/* Primary Store Actions: Navigate, Create Order, Check-In */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {selectedCustomerItem.navHref && (
                    <a
                      href={selectedCustomerItem.navHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-[96px] h-9 px-3 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Navigation className="w-3.5 h-3.5 shrink-0" />
                      <span>นำทาง</span>
                      <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
                    </a>
                  )}

                  {canCreateOrder && (
                    <button
                      type="button"
                      onClick={() => onOpenOrderForCustomer(selectedCustomerItem.customer)}
                      className="flex-1 min-w-[100px] h-9 px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                      <span>เปิดออเดอร์</span>
                    </button>
                  )}

                  {canCreateCheckIn && onNavigateToCheckIn && (
                    <button
                      type="button"
                      onClick={() => onNavigateToCheckIn(selectedCustomerItem.customer)}
                      className="flex-1 min-w-[90px] h-9 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Camera className="w-3.5 h-3.5 shrink-0" />
                      <span>เช็คอิน</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Desktop Right Filter & Store Roster Sidebar */}
        {isDesktopPanelOpen && (
          <div className="hidden lg:flex w-[340px] xl:w-[360px] shrink-0 h-full min-h-0 flex-col">
            {renderFilterPanelContent()}
          </div>
        )}
      </div>

      {/* Missing Coordinates Inspector Modal (Standard Centered Right-of-Sidebar Modal) */}
      {showMissingModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowMissingModal(false)}
          className="fixed inset-0 z-[3600] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-sm font-bold text-[#0F2747]">
                  รายชื่อร้านที่ยังไม่มีพิกัด ({missingCoordsCustomers.length.toLocaleString('th-TH')} ร้าน)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ร้านกลุ่มนี้ยังไม่มีค่าละติจูด/ลองจิจูดหรือลิงก์แผนที่ที่ถอดพิกัดได้ จึงยังไม่แสดงบนแผนที่
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMissingModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 px-5 py-2">
              {missingCoordsCustomers.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  ร้านค้าทั้งหมดในเงื่อนไขที่เลือกมีพิกัดครบถ้วนแล้ว
                </div>
              ) : (
                missingCoordsCustomers.map((item) => (
                  <div
                    key={item.key}
                    className="py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#0F2747] break-words">
                        {item.customer.name}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ backgroundColor: item.routeColor }}
                        />
                        <span>{item.routeLabel}</span>
                        <span>·</span>
                        <span>{item.salespersonLabel}</span>
                      </div>
                      {item.customer.address && (
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                          {item.customer.address}
                        </div>
                      )}
                    </div>
                    {item.customer.address && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(item.customer.address, `addr-${item.key}`)
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        {copiedId === `addr-${item.key}` ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>คัดลอกแล้ว</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>คัดลอกที่อยู่</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowMissingModal(false)}
                className="px-4 py-2 rounded-xl bg-[#1D5297] hover:bg-[#12376A] text-white text-xs font-semibold cursor-pointer"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Store Photo Lightbox (Centered Right-of-Sidebar on Desktop, Centered on Mobile) */}
      {viewingGallery && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setViewingGallery(null)}
          className="fixed inset-0 z-[3650] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 rounded-2xl border border-white/10 shadow-2xl max-w-3xl w-full max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-3 text-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ImageIcon className="w-4 h-4 text-[#D99B3E] shrink-0" />
                <span className="text-xs sm:text-sm font-bold truncate">
                  {viewingGallery.storeName}
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                  ({viewingGallery.index + 1}/{viewingGallery.photos.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setViewingGallery(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="ปิดรูปภาพ"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative flex-1 min-h-[240px] flex items-center justify-center p-3 bg-slate-950">
              <img
                src={viewingGallery.photos[viewingGallery.index]}
                alt={viewingGallery.storeName}
                className="max-h-[70dvh] max-w-full object-contain rounded-lg"
              />

              {viewingGallery.photos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setViewingGallery((prev) =>
                        prev
                          ? {
                              ...prev,
                              index:
                                (prev.index - 1 + prev.photos.length) %
                                prev.photos.length,
                            }
                          : null
                      )
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white text-slate-900 shadow-lg cursor-pointer"
                    aria-label="รูปก่อนหน้า"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setViewingGallery((prev) =>
                        prev
                          ? {
                              ...prev,
                              index: (prev.index + 1) % prev.photos.length,
                            }
                          : null
                      )
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white text-slate-900 shadow-lg cursor-pointer"
                    aria-label="รูปถัดไป"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
