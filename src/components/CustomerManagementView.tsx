import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  getDataScope,
  getScopedTeamMembers,
  hasPermission,
  isUserInTeam,
} from '../services/permissions';
import {
  UserPlus,
  Users,
  Search,
  Phone,
  User,
  MapPin,
  Navigation,
  ExternalLink,
  Save,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  PlusCircle,
  Clock,
  Sparkles,
  ShoppingBag,
  Building,
  Copy,
  Check,
  Calendar,
  Camera,
  Filter,
  CheckCircle,
  X,
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Trash2,
  AlertTriangle,
  Star,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { Customer, StaffUser, Route, DailyRouteSchedule } from '../types';
import { normalizeThaiPhone, toTelHref } from '../utils/phoneUtils';
import { findCustomerDuplicates } from '../utils/customerDuplicateUtils';
import { StorePhotoUploader } from './StorePhotoUploader';
import {
  getCachedPreUploadedUrl,
  extractDriveFileId,
  getDriveImageDisplayUrl,
} from '../services/googleDrive';
import {
  getTodayDateIso,
  getTodayThaiDay,
  formatDatabaseDateTime,
  getEffectiveRoutesForDate,
  isCustomerInDatePlan,
  doesCustomerMatchRouteById,
  doesRouteBelongToSales,
  doesRouteBelongToUser,
  isCustomerBelongingToUser,
} from '../utils/callPlanUtils';

interface CustomerManagementViewProps {
  customers: Customer[];
  currentUser: StaffUser;
  routes: Route[];
  dailySchedules?: Record<string, DailyRouteSchedule>;
  staffList?: StaffUser[];
  onManageRoutes: () => void;
  onSaveCustomer: (customer: {
    id?: string;
    name: string;
    phone: string;
    address: string;
    mapsUrl: string;
    routeName?: string;
    photoUrls?: string[];
    customerCode?: string;
    locationArea?: string;
    oneWayDistanceKm?: number;
  }) => Promise<boolean>;
  onDeleteCustomer?: (customer: Customer) => Promise<boolean>;
  onRefreshCustomers: () => Promise<void>;
  onOpenOrderForCustomer: (customer: Customer) => void;
  onNavigateToCheckIn?: (customer: Customer) => void;
  sheetsConnected: boolean;
}

export const CustomerManagementView: React.FC<CustomerManagementViewProps> = ({
  customers,
  currentUser,
  routes,
  dailySchedules = {},
  staffList = [],
  onManageRoutes,
  onSaveCustomer,
  onDeleteCustomer,
  onRefreshCustomers,
  onOpenOrderForCustomer,
  onNavigateToCheckIn,
  sheetsConnected,
}) => {
  const todayIso = useMemo(() => getTodayDateIso(), []);
  const todayThai = useMemo(() => getTodayThaiDay(), []);
  const canCreateCustomer = hasPermission(currentUser, 'customers:create');
  const canEditCustomer = hasPermission(currentUser, 'customers:edit');
  const canDeleteCustomer = hasPermission(currentUser, 'customers:delete');

  // Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [routeName, setRouteName] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [customerCode, setCustomerCode] = useState('');
  const [locationArea, setLocationArea] = useState('');
  const [oneWayDistanceInput, setOneWayDistanceInput] = useState('');

  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [confirmBranchDuplicate, setConfirmBranchDuplicate] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [viewingGallery, setViewingGallery] = useState<{
    storeName: string;
    photos: string[];
    index: number;
  } | null>(null);

  // Sales data scope: 'all' sees all; 'team' sees only team members; 'own' sees only self
  const salesScope = getDataScope(currentUser, 'sales');
  const isTeamScope = salesScope === 'team';
  const canViewAllRoutes = salesScope !== 'own';

  const scopedTeamMembers = useMemo(() => {
    if (!isTeamScope || !currentUser) return [];
    return getScopedTeamMembers(currentUser, staffList, 'sales');
  }, [isTeamScope, currentUser, staffList]);

  // Call Plan & Daily Route Filters (default to 'all' so customer directory & search work immediately across authorized customers)
  const [filterMode, setFilterMode] = useState<'today' | 'all' | 'by_route'>('all');
  const [selectedRouteId, setSelectedRouteId] = useState<string>('all');
  const [selectedSales, setSelectedSales] = useState<string>(
    currentUser?.name || 'all'
  );

  // Search & Pagination State
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [visibleCustomerCount, setVisibleCustomerCount] = useState<number>(24);

  useEffect(() => {
    setVisibleCustomerCount(24);
  }, [searchQuery, filterMode, selectedRouteId, selectedSales]);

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

  // Routes available in the 'ตามสายการเข้าเยี่ยม' filter dropdown, scoped by selected salesperson
  const routesForRouteFilter = useMemo(() => {
    if (!canViewAllRoutes) return scopedRoutes;
    if (!selectedSales || selectedSales === 'all') return scopedRoutes;
    return scopedRoutes.filter((r) => doesRouteBelongToSales(r, selectedSales));
  }, [canViewAllRoutes, scopedRoutes, selectedSales]);

  useEffect(() => {
    if (
      !canViewAllRoutes &&
      !editingId &&
      routeName &&
      !scopedRoutes.some((r) => (r.id || r.name) === routeName)
    ) {
      setRouteName('');
    }
  }, [canViewAllRoutes, editingId, routeName, scopedRoutes]);

  useEffect(() => {
    if (selectedRouteId !== 'all' && !routesForRouteFilter.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId('all');
    }
  }, [selectedRouteId, routesForRouteFilter]);

  useEffect(() => {
    setSelectedSales(currentUser?.name || 'all');
  }, [canViewAllRoutes, currentUser?.id, currentUser?.name]);

  // Unique sales reps list for filter dropdown (scoped to team when sales scope is 'team')
  const salesOptions = useMemo(() => {
    const names = new Set<string>();
    if (isTeamScope) {
      scopedTeamMembers.forEach((s) => {
        if (s.name) names.add(s.name);
      });
      scopedRoutes.forEach((r) => {
        if (r.salesrepName) names.add(r.salesrepName);
      });
      if (currentUser?.name) names.add(currentUser.name);
      return Array.from(names).sort((a, b) => a.localeCompare(b, 'th'));
    }
    routes.forEach((r) => {
      if (r.salesrepName) names.add(r.salesrepName);
    });
    staffList.forEach((s) => {
      if (s.name && isUserInTeam(s, 'sales')) names.add(s.name);
    });
    if (currentUser?.name) names.add(currentUser.name);
    return Array.from(names);
  }, [isTeamScope, scopedTeamMembers, scopedRoutes, routes, staffList, currentUser]);

  const effectiveSelectedSales = canViewAllRoutes ? selectedSales : 'all';

  // Active routes scheduled today via ปฏิทินแผนวิ่งสาย
  const dailyRoutesForView = useMemo(() => {
    return getEffectiveRoutesForDate({
      dateStr: todayIso,
      dailySchedules,
      routes: scopedRoutes,
      selectedSales: effectiveSelectedSales,
    });
  }, [todayIso, dailySchedules, scopedRoutes, effectiveSelectedSales]);

  // Customer count for today's calendar schedule
  const todayPlanCount = useMemo(() => {
    return scopedCustomers.filter((c) =>
      isCustomerInDatePlan({
        customer: c,
        dateStr: todayIso,
        dailySchedules,
        selectedSales: effectiveSelectedSales,
        routes: scopedRoutes,
      })
    ).length;
  }, [scopedCustomers, todayIso, dailySchedules, effectiveSelectedSales, scopedRoutes]);

  // Robust search matcher across customer fields (prevents empty digit string from matching all customers)
  const matchesCustomerSearch = (c: Customer, query: string): boolean => {
    const q = query.trim().toLowerCase();
    if (!q) return true;

    const tokens = q.split(/\s+/).filter(Boolean);
    const nameStr = String(c?.name || '').toLowerCase();
    const addrStr = String(c?.address || '').toLowerCase();
    const routeStr = String(c?.routeName || '').toLowerCase();
    const routeIdStr = String(c?.routeId || '').toLowerCase();
    const salesStr = String(c?.salespersonName || '').toLowerCase();
    const notesStr = String(c?.notes || '').toLowerCase();
    const phoneRaw = String(c?.phone || '').toLowerCase();
    const phoneDigits = phoneRaw.replace(/[^0-9]/g, '');

    return tokens.every((token) => {
      const tokenDigits = token.replace(/[^0-9]/g, '');
      const matchesText =
        nameStr.includes(token) ||
        addrStr.includes(token) ||
        routeStr.includes(token) ||
        routeIdStr.includes(token) ||
        salesStr.includes(token) ||
        notesStr.includes(token) ||
        phoneRaw.includes(token);
      const matchesDigits = tokenDigits.length > 0 && phoneDigits.includes(tokenDigits);
      return matchesText || matchesDigits;
    });
  };

  // Count matches across all accessible customers when searching
  const allSearchMatchedCount = useMemo(() => {
    if (!scopedCustomers || scopedCustomers.length === 0) return 0;
    if (!searchQuery.trim()) return scopedCustomers.length;
    return scopedCustomers.filter((c) => matchesCustomerSearch(c, searchQuery)).length;
  }, [scopedCustomers, searchQuery]);

  // Customers narrowed by selected salesperson (defaults to logged-in user's own name)
  const salesFilteredCustomers = useMemo(() => {
    if (!scopedCustomers || scopedCustomers.length === 0) return [];
    if (!canViewAllRoutes || !effectiveSelectedSales || effectiveSelectedSales === 'all') {
      return scopedCustomers;
    }
    const targetNorm = effectiveSelectedSales.trim().toLowerCase();
    const isSelfTarget =
      Boolean(currentUser?.name) && targetNorm === String(currentUser.name).trim().toLowerCase();
    return scopedCustomers.filter((c) => {
      if (isSelfTarget && isCustomerBelongingToUser(c, currentUser, scopedRoutes, routes)) {
        return true;
      }
      if (String(c.salespersonName || '').trim().toLowerCase() === targetNorm) {
        return true;
      }
      return routesForRouteFilter.some((r) => doesCustomerMatchRouteById(c, r, routes));
    });
  }, [
    scopedCustomers,
    canViewAllRoutes,
    effectiveSelectedSales,
    currentUser,
    scopedRoutes,
    routes,
    routesForRouteFilter,
  ]);

  // Filtered customer list
  const filteredCustomers = useMemo(() => {
    if (!salesFilteredCustomers || salesFilteredCustomers.length === 0) return [];

    let list = salesFilteredCustomers;

    // Apply Calendar Schedule / Route Filter
    if (filterMode === 'today') {
      list = list.filter((c) =>
        isCustomerInDatePlan({
          customer: c,
          dateStr: todayIso,
          dailySchedules,
          selectedSales: effectiveSelectedSales,
          routes: scopedRoutes,
        })
      );
    } else if (filterMode === 'by_route') {
      if (selectedRouteId && selectedRouteId !== 'all') {
        const targetRoute = routesForRouteFilter.find((r) => r.id === selectedRouteId);
        list = list.filter((c) =>
          targetRoute ? doesCustomerMatchRouteById(c, targetRoute, routes) : false
        );
      } else if (canViewAllRoutes && effectiveSelectedSales !== 'all') {
        list = list.filter((c) =>
          routesForRouteFilter.some((r) => doesCustomerMatchRouteById(c, r, routes))
        );
      } else if (!canViewAllRoutes) {
        list = list.filter((c) =>
          routesForRouteFilter.some((r) => doesCustomerMatchRouteById(c, r, routes))
        );
      }
    }

    // Text search
    if (searchQuery.trim()) {
      list = list.filter((c) => matchesCustomerSearch(c, searchQuery));
    }

    return list;
  }, [
    salesFilteredCustomers,
    filterMode,
    todayIso,
    dailySchedules,
    effectiveSelectedSales,
    selectedRouteId,
    scopedRoutes,
    routesForRouteFilter,
    routes,
    canViewAllRoutes,
    searchQuery,
  ]);

  // GPS Capture (supports cached recent fix + fast low-accuracy fallback + silent auto-capture)
  const handleCaptureGPS = (silent = false) => {
    if (!navigator.geolocation) {
      if (!silent) setErrorMsg('เบราว์เซอร์ไม่รองรับการจับพิกัด GPS');
      return;
    }

    setIsLocating(true);
    if (!silent) setErrorMsg(null);

    const onSuccess = (position: GeolocationPosition) => {
      const lat = position.coords.latitude;
      const lng = position.coords.longitude;
      const generatedUrl = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
      setMapsUrl((prev) => (silent && prev.trim() ? prev : generatedUrl));
      setIsLocating(false);
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        // Fallback once to faster network/cell positioning on timeout or unavailable
        if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
          navigator.geolocation.getCurrentPosition(
            onSuccess,
            (fallbackErr) => {
              console.warn('Geolocation fallback error:', fallbackErr);
              setIsLocating(false);
              if (!silent) {
                setErrorMsg('ไม่สามารถจับพิกัด GPS ได้ กรุณาเปิดสิทธิ์ Location หรือวางลิ้งก์จาก Google Maps');
              }
            },
            { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
          );
          return;
        }
        console.warn('Geolocation error:', err);
        setIsLocating(false);
        if (!silent) {
          setErrorMsg('ไม่สามารถจับพิกัด GPS ได้ กรุณาเปิดสิทธิ์ Location หรือวางลิ้งก์จาก Google Maps');
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 20000 }
    );
  };

  // Update selected route in form
  const handleRouteChange = (newRouteName: string) => {
    setRouteName(newRouteName);
  };

  // Real-time strict duplicate detection (checks against ALL customers in system)
  const duplicateCheck = useMemo(
    () =>
      findCustomerDuplicates(customers, {
        id: editingId,
        name,
        phone,
      }),
    [customers, editingId, name, phone]
  );

  // Reset branch confirmation whenever name, phone, or editing target changes
  useEffect(() => {
    setConfirmBranchDuplicate(false);
  }, [name, phone, editingId, isFormModalOpen]);

  // Submit New / Edited Customer
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanRouteName = String(routeName || '').trim();
    const cleanAddress = String(address || '').trim();
    const cleanMapsUrl = String(mapsUrl || '').trim();

    if (!cleanName) {
      setErrorMsg('กรุณากรอกชื่อลูกค้า');
      return;
    }

    if (!cleanPhone) {
      setErrorMsg('กรุณากรอกเบอร์โทรศัพท์ลูกค้า');
      return;
    }

    // Strict duplicate check: block exact (name + phone) duplicate, require explicit confirmation for partial duplicate
    if (duplicateCheck.hasExactDuplicate) {
      setErrorMsg(
        'พบลูกค้าชื่อและเบอร์โทรนี้ในระบบแล้ว ไม่สามารถบันทึกซ้ำได้ กรุณากดแก้ไขข้อมูลลูกค้าเดิมแทน'
      );
      return;
    }
    if (duplicateCheck.hasPartialDuplicate && !confirmBranchDuplicate) {
      setErrorMsg(
        'พบข้อมูลลูกค้าที่ชื่อหรือเบอร์โทรซ้ำกับในระบบ กรุณาติ๊กยืนยันว่าเป็นคนละสาขา หรือเลือกแก้ไขรายการเดิมแทน'
      );
      return;
    }

    if (!cleanRouteName) {
      setErrorMsg('กรุณาระบุสายการเข้าเยี่ยม');
      return;
    }
    if (!cleanAddress) {
      setErrorMsg('กรุณากรอกที่อยู่จัดส่ง');
      return;
    }
    if (!cleanMapsUrl) {
      setErrorMsg('กรุณากรอกลิ้งก์โลเคชั่น (Google Maps Link) หรือกดจับพิกัด GPS');
      return;
    }
    if (photoUrls.length < 1) {
      setErrorMsg('กรุณาแนบรูปถ่ายหน้าร้านค้าอย่างน้อย 1 รูป (สูงสุด 3 รูป)');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setUploadStatusText('กำลังบันทึก...');
    try {
      // Reuse any Drive URLs that already finished pre-uploading; remaining photos upload in parallel in background
      const finalPhotoUrls = photoUrls
        .slice(0, 3)
        .map((url) => getCachedPreUploadedUrl(url) || url);

      const parsedOneWayKm = Number(String(oneWayDistanceInput || '').replace(/,/g, '').trim());
      const validOneWayKm =
        String(oneWayDistanceInput || '').trim() !== '' &&
        Number.isFinite(parsedOneWayKm) &&
        parsedOneWayKm >= 0
          ? Math.round(parsedOneWayKm * 100) / 100
          : undefined;

      const success = await onSaveCustomer({
        id: editingId || undefined,
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        mapsUrl: cleanMapsUrl,
        routeName: cleanRouteName,
        photoUrls: finalPhotoUrls,
        customerCode: customerCode.trim() || undefined,
        locationArea: locationArea.trim() || undefined,
        oneWayDistanceKm: validOneWayKm,
      });

      if (success) {
        setSuccessMsg(
          editingId
            ? `อัปเดตข้อมูลลูกค้า "${cleanName}" สำเร็จแล้ว!`
            : `บันทึกลูกค้า "${cleanName}" ลงระบบเรียบร้อยแล้ว!`
        );
        // Reset form and close modal
        setEditingId(null);
        setName('');
        setPhone('');
        setAddress('');
        setRouteName('');
        setMapsUrl('');
        setPhotoUrls([]);
        setCustomerCode('');
        setLocationArea('');
        setOneWayDistanceInput('');
        setConfirmBranchDuplicate(false);
        setErrorMsg(null);
        setIsFormModalOpen(false);
      } else {
        setErrorMsg('ไม่สามารถบันทึกข้อมูลลูกค้าได้ กรุณาตรวจสอบข้อมูลซ้ำหรือการเชื่อมต่อ');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูลลูกค้า');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
      setUploadStatusText(null);
    }
  };

  // Refresh Customer List
  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshCustomers();
    } finally {
      setIsRefreshing(false);
    }
  };

  // Copy helper
  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  // Open Add New Customer popup (auto-select today's scheduled route or sole route & silently capture GPS)
  const handleOpenAddModal = () => {
    setEditingId(null);
    setName('');
    setPhone('');
    setAddress('');
    const defaultRoute = dailyRoutesForView[0] || (scopedRoutes.length === 1 ? scopedRoutes[0] : undefined);
    setRouteName(defaultRoute ? String(defaultRoute.id || defaultRoute.name) : '');
    setMapsUrl('');
    setPhotoUrls([]);
    setCustomerCode('');
    setLocationArea('');
    setOneWayDistanceInput('');
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsFormModalOpen(true);
    handleCaptureGPS(true);
  };

  // Fill form with existing customer to edit in popup
  const handleEditClick = (c: Customer) => {
    setEditingId(c.id || null);
    setName(String(c.name || ''));
    setPhone(String(c.phone || ''));
    setAddress(String(c.address || ''));
    const matchedRoute = routes.find((r) => doesCustomerMatchRouteById(c, r, routes));
    setRouteName(String(matchedRoute?.id || c.routeId || c.routeName || ''));
    setMapsUrl(String(c.mapsUrl || ''));
    setPhotoUrls(Array.isArray(c.photoUrls) ? c.photoUrls.filter(Boolean).slice(0, 3) : []);
    setCustomerCode(String(c.customerCode || ''));
    setLocationArea(String(c.locationArea || ''));
    setOneWayDistanceInput(
      typeof c.oneWayDistanceKm === 'number' && Number.isFinite(c.oneWayDistanceKm)
        ? String(c.oneWayDistanceKm)
        : ''
    );
    setErrorMsg(null);
    setIsFormModalOpen(true);
  };

  const handleCloseFormModal = () => {
    if (isSubmitting) return;
    setIsFormModalOpen(false);
    setEditingId(null);
    setName('');
    setPhone('');
    setAddress('');
    setRouteName('');
    setMapsUrl('');
    setPhotoUrls([]);
    setCustomerCode('');
    setLocationArea('');
    setOneWayDistanceInput('');
    setErrorMsg(null);
  };

  useEffect(() => {
    if (!isFormModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        handleCloseFormModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFormModalOpen, isSubmitting]);

  useEffect(() => {
    if (!viewingGallery) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewingGallery(null);
      } else if (e.key === 'ArrowRight' && viewingGallery.photos.length > 1) {
        setViewingGallery((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % prev.photos.length } : null
        );
      } else if (e.key === 'ArrowLeft' && viewingGallery.photos.length > 1) {
        setViewingGallery((prev) =>
          prev
            ? { ...prev, index: (prev.index - 1 + prev.photos.length) % prev.photos.length }
            : null
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingGallery]);

  const handlePhotoImgError = (e: React.SyntheticEvent<HTMLImageElement>, rawUrl: string, size = 400) => {
    const img = e.currentTarget;
    if (img.dataset.fallbackTried === '1') return;
    img.dataset.fallbackTried = '1';
    const fileId = extractDriveFileId(rawUrl);
    if (fileId) {
      img.src = `https://lh3.googleusercontent.com/d/${fileId}=w${size}`;
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Page Header & Add New Customer Button */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 leading-tight">
              ข้อมูลลูกค้า
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {canViewAllRoutes
                ? `รายชื่อลูกค้าทั้งหมดในระบบ (${scopedCustomers.length} ร้านค้า)`
                : `รายชื่อลูกค้าในความรับผิดชอบของคุณ (${scopedCustomers.length} ร้านค้า)`}
            </p>
          </div>
        </div>

        {canCreateCustomer && (
          <button
            type="button"
            onClick={handleOpenAddModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all cursor-pointer shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>เพิ่มลูกค้าใหม่</span>
          </button>
        )}
      </div>

      {/* Success Banner after saving from popup */}
      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs sm:text-sm text-emerald-800 flex items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span className="font-semibold">{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="ปิดข้อความแจ้งเตือน"
            className="text-emerald-600 hover:text-emerald-900 p-1 rounded-lg hover:bg-emerald-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Full-Width Customer Database Directory */}
      <div className="space-y-4">
        {/* Call Plan Filter Toolbar Card */}
          <div className="bg-white rounded-2xl p-3 sm:p-4 border border-slate-200/80 shadow-xs space-y-2.5 sm:space-y-3">
            
            {/* Top row: Mode Tabs + Top-Right Refresh Button */}
            <div className="flex items-start sm:items-center justify-between gap-2">
              <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setFilterMode('today')}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer shadow-2xs ${
                    filterMode === 'today'
                      ? 'bg-blue-600 text-white ring-2 ring-blue-600/30'
                      : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200'
                  }`}
                >
                  <span>⭐ สายเข้าเยี่ยมวันนี้ (วัน{todayThai})</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    filterMode === 'today' ? 'bg-white text-blue-700' : 'bg-blue-200 text-blue-900'
                  }`}>
                    {todayPlanCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all cursor-pointer ${
                    filterMode === 'all'
                      ? 'bg-slate-800 text-white ring-2 ring-slate-800/30 shadow-2xs font-bold'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{canViewAllRoutes ? 'ลูกค้าทั้งหมด' : 'ลูกค้าของฉัน'}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    filterMode === 'all' ? 'bg-slate-700 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {salesFilteredCustomers.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setFilterMode('by_route')}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all cursor-pointer ${
                    filterMode === 'by_route'
                      ? 'bg-emerald-600 text-white ring-2 ring-emerald-600/30 shadow-2xs font-bold'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>ตามสายการเข้าเยี่ยม</span>
                </button>
              </div>

              {/* Top-Right Refresh Button */}
              <div className="shrink-0">
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  aria-label="รีเฟรชฐานข้อมูลลูกค้า"
                  title="รีเฟรชข้อมูลลูกค้าจากฐานข้อมูล"
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 active:scale-95 border border-blue-200 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">{isRefreshing ? 'กำลังดึง...' : 'รีเฟรช'}</span>
                </button>
              </div>
            </div>

            {/* Sub-Filters: Salesperson (admin/manager only) & Specific Route selector */}
            {(canViewAllRoutes || filterMode === 'by_route') && (
              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5 min-w-0">
                
                {/* Sales Rep Selector (Admin & Manager only) */}
                {canViewAllRoutes && (
                  <div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0">
                    <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap shrink-0">เซลล์ผู้ดูแล:</span>
                    <select
                      value={selectedSales}
                      onChange={(e) => setSelectedSales(e.target.value)}
                      className="flex-1 sm:flex-none min-w-0 w-full sm:w-auto max-w-full truncate text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 sm:py-1 font-medium text-slate-700 focus:bg-white"
                    >
                      <option value="all">ทั้งหมด (ทุกเซลล์)</option>
                      {salesOptions.map((s) => (
                        <option key={s} value={s}>
                          {s} {currentUser?.name === s ? '(คุณ)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* By Route Dropdown (filtered by salesperson's routes & matched by route ID) */}
                {filterMode === 'by_route' && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 w-full sm:w-auto min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {!canViewAllRoutes && currentUser?.name && (
                        <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-2 py-1 whitespace-nowrap">
                          เซลล์ผู้ดูแล: {currentUser.name}
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">เลือกสายการเข้าเยี่ยม:</span>
                    </div>
                    <select
                      value={selectedRouteId}
                      onChange={(e) => setSelectedRouteId(e.target.value)}
                      className="w-full sm:w-auto sm:max-w-[360px] max-w-full min-w-0 truncate text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg px-2.5 py-1.5 sm:py-1 font-semibold focus:bg-white"
                    >
                      <option value="all">
                        {canViewAllRoutes
                          ? selectedSales !== 'all'
                            ? `ทุกสายของ ${selectedSales} (${routesForRouteFilter.length})`
                            : 'ทุกสายการเข้าเยี่ยม'
                          : `ทุกสายการเข้าเยี่ยมของฉัน (${routesForRouteFilter.length})`}
                      </option>
                      {routesForRouteFilter.map((r, idx) => (
                        <option key={`${r.id || r.name}-${idx}`} value={r.id}>
                          {r.id ? `${r.id} - ` : ''}{r.name}{r.salesrepName ? ` • ${r.salesrepName}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              </div>
            )}

            {/* Daily Call Plan Banner Status */}
            {filterMode === 'today' && (
              <div className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                dailyRoutesForView.length > 0
                  ? 'bg-blue-50/70 border-blue-200 text-blue-900'
                  : 'bg-amber-50/70 border-amber-200 text-amber-900'
              }`}>
                <div className="space-y-0.5 text-xs">
                  <div className="font-bold flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      แผนเข้าเยี่ยมประจำวัน{todayThai} (วันนี้):
                    </span>
                    {dailyRoutesForView.length > 0 ? (
                      <span className="font-semibold text-blue-700">
                        {dailyRoutesForView.map(r => `${r.name} (${r.id})`).join(', ')}
                      </span>
                    ) : (
                      <span className="font-normal text-amber-700">ยังไม่มีสายที่ผูกกับวันนี้</span>
                    )}
                  </div>
                  <div className="text-[11px] opacity-80">
                    เป้าหมายเข้าเยี่ยม: <span className="font-bold">{filteredCustomers.length}</span> ร้านค้า
                    {canViewAllRoutes && selectedSales !== 'all' && ` • เฉพาะเซลล์: ${selectedSales}`}
                    {!canViewAllRoutes && currentUser?.name && ` • เฉพาะสายของคุณ (${currentUser.name})`}
                  </div>
                </div>
              </div>
            )}

            {/* Search Input */}
            <div className="space-y-1.5">
              <div className="relative">
                <input
                  id="customer-search-input"
                  type="text"
                  aria-label="ค้นหาลูกค้า"
                  placeholder="ค้นหาชื่อร้านค้า, เบอร์โทร, สาย หรือที่อยู่..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-9 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all text-slate-800 placeholder:text-slate-400"
                />
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="ล้างคำค้นหา"
                    className="w-6 h-6 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {searchQuery.trim() && filterMode !== 'all' && allSearchMatchedCount > filteredCustomers.length && (
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800">
                  <span>
                    พบทั้งหมด <strong>{allSearchMatchedCount}</strong> รายในฐานข้อมูลลูกค้า (แสดงเฉพาะในตัวกรองนี้ {filteredCustomers.length} ราย)
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="font-bold text-blue-700 hover:text-blue-900 underline shrink-0 cursor-pointer"
                  >
                    ค้นหาจากลูกค้าทั้งหมด
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Customer Cards List */}
          {filteredCustomers.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 border border-slate-200/80 shadow-xs text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
                <Users className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-800">
                  {searchQuery.trim()
                    ? `ไม่พบรายชื่อลูกค้าที่ตรงกับ "${searchQuery.trim()}"`
                    : filterMode === 'today'
                    ? `ไม่มีรายชื่อลูกค้าในสายเข้าเยี่ยมวัน${todayThai}`
                    : 'ไม่พบรายชื่อลูกค้าตามเงื่อนไขที่เลือก'}
                </h4>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  {searchQuery.trim()
                    ? filterMode !== 'all' && allSearchMatchedCount > 0
                      ? `พบ ${allSearchMatchedCount} รายในฐานข้อมูลลูกค้าทั้งหมด กดปุ่มด้านล่างเพื่อแสดงผลการค้นหาจากลูกค้าทั้งหมด`
                      : 'ลองปรับคำค้นหาใหม่อีกครั้ง หรือล้างคำค้นหา'
                    : filterMode === 'today'
                    ? `ยังไม่มีลูกค้าที่ผูกกับสายที่เข้าเยี่ยมในวัน${todayThai} คุณสามารถกดดู "ลูกค้าทั้งหมด" หรือเพิ่มลูกค้าใหม่ได้`
                    : 'สามารถกดปุ่ม "เพิ่มลูกค้าใหม่" ด้านบนเพื่อเพิ่มลูกค้า หรือเลือกดูตัวกรองอื่น'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                {searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    ล้างคำค้นหา
                  </button>
                )}
                {filterMode !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="px-3.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    {searchQuery.trim() && allSearchMatchedCount > 0
                      ? `ดูผลค้นหาในลูกค้าทั้งหมด (${allSearchMatchedCount} ราย)`
                      : `ดูรายชื่อ${canViewAllRoutes ? 'ลูกค้าทั้งหมด' : 'ลูกค้าของฉัน'} (${scopedCustomers.length} ร้าน)`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>เพิ่มลูกค้าใหม่</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500 px-1 font-medium">
                <span>
                  แสดง {Math.min(visibleCustomerCount, filteredCustomers.length)} จาก {filteredCustomers.length} รายการ
                </span>
                {filterMode === 'today' && (
                  <span className="text-blue-600 font-semibold flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" />
                    สายเข้าเยี่ยมวัน{todayThai}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredCustomers.slice(0, visibleCustomerCount).map((cust, idx) => {
                const isTodayPlan = isCustomerInDatePlan({
                  customer: cust,
                  dateStr: todayIso,
                  dailySchedules,
                  routes: scopedRoutes,
                });
                const custPhotos = Array.isArray(cust.photoUrls)
                  ? cust.photoUrls.filter((u) => Boolean(getDriveImageDisplayUrl(u, 300))).slice(0, 3)
                  : [];
                const primaryPhoto = custPhotos[0];
                const extraPhotos = custPhotos.slice(1);

                return (
                  <div
                    key={`${cust.id || cust?.name || 'cust'}-${cust.phone || ''}-${idx}`}
                    className={`content-auto bg-white rounded-2xl p-3 sm:p-4 border transition-all group flex flex-col justify-between h-full ${
                      isTodayPlan && filterMode !== 'today'
                        ? 'border-blue-300 ring-1 ring-blue-500/10 shadow-xs'
                        : 'border-slate-200/80 shadow-xs hover:border-blue-300'
                    }`}
                  >
                    {/* Main Compact Row: Photo on Left + Store Details on Right */}
                    <div className="flex items-start gap-3">
                      {/* Left: Storefront Photo Preview / Mini-Gallery */}
                      {(() => {
                        const primaryPhotoUrl = primaryPhoto
                          ? getDriveImageDisplayUrl(primaryPhoto, 400)
                          : '';
                        const validExtraPhotos = extraPhotos
                          .map((pUrl, extraIdx) => ({
                            raw: pUrl,
                            display: getDriveImageDisplayUrl(pUrl, 240),
                            extraIdx,
                          }))
                          .filter((item) => Boolean(item.display));
                        return (
                          <div className="w-20 sm:w-24 shrink-0 flex flex-col gap-1">
                            {primaryPhotoUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setViewingGallery({
                                    storeName: cust.name || 'ร้านค้า',
                                    photos: custPhotos.filter((p) => Boolean(getDriveImageDisplayUrl(p, 400))),
                                    index: 0,
                                  })
                                }
                                title="แตะเพื่อดูรูปหน้าร้านค้าขนาดใหญ่"
                                className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 hover:border-blue-400 hover:ring-2 hover:ring-blue-500/20 transition-all cursor-pointer block"
                              >
                                <img
                                  src={primaryPhotoUrl}
                                  onError={(e) => handlePhotoImgError(e, primaryPhoto!, 400)}
                                  alt={`${cust.name} รูปหน้าร้าน`}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                />
                                {custPhotos.length > 1 && (
                                  <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold backdrop-blur-[1px]">
                                    <Camera className="w-2.5 h-2.5" />
                                    <span>{custPhotos.length}</span>
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-xl border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-1 px-1.5 text-center text-slate-400 select-none">
                                <ImageIcon className="w-5 h-5 text-slate-300 shrink-0" />
                                <span className="text-[10px] font-medium leading-tight">
                                  ยังไม่มีรูปร้านค้า
                                </span>
                              </div>
                            )}

                            {/* Extra Photos (2nd & 3rd) Mini Strip directly below main photo */}
                            {validExtraPhotos.length > 0 && (
                              <div className="grid grid-cols-2 gap-1">
                                {validExtraPhotos.map(({ raw: pUrl, display, extraIdx }) => (
                                  <button
                                    key={`${cust.id || idx}-extra-${extraIdx}`}
                                    type="button"
                                    onClick={() =>
                                      setViewingGallery({
                                        storeName: cust.name || 'ร้านค้า',
                                        photos: custPhotos.filter((p) => Boolean(getDriveImageDisplayUrl(p, 400))),
                                        index: extraIdx + 1,
                                      })
                                    }
                                    title={`ดูรูปหน้าร้านที่ ${extraIdx + 2}`}
                                    className="relative h-8 sm:h-9 w-full rounded-lg overflow-hidden border border-slate-200 bg-slate-100 hover:border-blue-400 transition-all cursor-pointer"
                                  >
                                    <img
                                      src={display}
                                      onError={(e) => handlePhotoImgError(e, pUrl, 240)}
                                      alt={`${cust.name} รูปที่ ${extraIdx + 2}`}
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Right: Store Info & Top-Right Edit Button */}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Top Header: Store Name + Edit / Delete Buttons */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="font-bold text-slate-900 text-sm sm:text-[15px] leading-snug line-clamp-2">
                              {cust?.name}
                            </h4>
                            {(cust?.customerCode || cust?.locationArea || (typeof cust?.oneWayDistanceKm === 'number' && cust.oneWayDistanceKm > 0)) && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                                {cust.customerCode && (
                                  <span className="font-mono font-semibold text-slate-700">
                                    รหัส {cust.customerCode}
                                  </span>
                                )}
                                {cust.customerCode && (cust.locationArea || (typeof cust.oneWayDistanceKm === 'number' && cust.oneWayDistanceKm > 0)) && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {cust.locationArea && <span>{cust.locationArea}</span>}
                                {cust.locationArea && typeof cust.oneWayDistanceKm === 'number' && cust.oneWayDistanceKm > 0 && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {typeof cust.oneWayDistanceKm === 'number' && cust.oneWayDistanceKm > 0 && (
                                  <span className="font-medium text-blue-700">
                                    ระยะ {cust.oneWayDistanceKm} กม. (ไป-กลับ {(cust.oneWayDistanceKm * 2).toLocaleString('en-US', { maximumFractionDigits: 2 })} กม.)
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {canEditCustomer && (
                              <button
                                type="button"
                                onClick={() => handleEditClick(cust)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:text-blue-700 bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 rounded-lg transition-colors cursor-pointer"
                                title="แก้ไขข้อมูลลูกค้า"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>แก้ไข</span>
                              </button>
                            )}
                            {canDeleteCustomer && onDeleteCustomer && (
                              <button
                                type="button"
                                onClick={() => setDeletingCustomer(cust)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 bg-rose-50/70 hover:bg-rose-100 border border-rose-200/80 hover:border-rose-300 rounded-lg transition-colors cursor-pointer"
                                title="ลบลูกค้าออกจากระบบ"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>ลบ</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Compact Badges: Route + Today Plan + Visit Days */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {cust.routeName && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 text-blue-800">
                              <Navigation className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate max-w-[140px] sm:max-w-none">{cust.routeName}</span>
                            </span>
                          )}

                          {isTodayPlan && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800">
                              <Star className="w-2.5 h-2.5 fill-current shrink-0" />
                              <span>นัดเยี่ยมวันนี้</span>
                            </span>
                          )}
                        </div>

                        {/* Address with Copy button */}
                        {cust.address && (
                          <div className="flex items-start gap-1 text-xs text-slate-600 leading-relaxed">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span className="line-clamp-2 flex-1 min-w-0">{cust.address}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(cust.address, `addr-${idx}`)}
                              title="คัดลอกที่อยู่"
                              className="p-1 -m-0.5 text-slate-400 hover:text-blue-600 shrink-0 cursor-pointer rounded"
                            >
                              {copiedId === `addr-${idx}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Compact Mobile-Friendly Footer: Phone + Map Quick Actions & Updated Timestamp */}
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {cust.phone && toTelHref(cust.phone) && (
                          <a
                            href={toTelHref(cust.phone)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/80 hover:bg-blue-100 active:scale-[0.98] transition-all"
                          >
                            <Phone className="w-3.5 h-3.5 shrink-0" />
                            <span>{normalizeThaiPhone(cust.phone)}</span>
                          </a>
                        )}

                        {cust.mapsUrl && (
                          <a
                            href={cust.mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 hover:bg-emerald-100 active:scale-[0.98] transition-all"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            <span>แผนที่</span>
                          </a>
                        )}
                      </div>

                      {cust.updatedAt && (
                        <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] text-slate-400 ml-auto">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>อัปเดต: {formatDatabaseDateTime(cust.updatedAt)}</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>

              {filteredCustomers.length > visibleCustomerCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCustomerCount((prev) => prev + 24)}
                  className="w-full py-3 px-4 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold rounded-xl text-xs sm:text-sm transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>แสดงรายชื่อเพิ่มเติม (+24 จากทั้งหมด {filteredCustomers.length} ราย)</span>
                </button>
              )}
            </div>
          )}
      </div>

      {/* Add / Edit Customer Popup Modal */}
      {isFormModalOpen && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          onClick={handleCloseFormModal}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-4 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base leading-tight">
                    {editingId ? 'แก้ไขข้อมูลลูกค้า' : 'เพิ่มลูกค้าใหม่'}
                  </h3>
                  <p className="text-[11px] text-blue-100 mt-0.5">
                    กรอกข้อมูลลูกค้าและพิกัดร้านค้าเพื่อบันทึกลงระบบ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseFormModal}
                disabled={isSubmitting}
                aria-label="ปิดหน้าต่าง"
                className="text-white/80 hover:text-white p-1.5 rounded-lg hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
              {/* Error Message */}
              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* 1. Customer Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ชื่อลูกค้า / ชื่อร้านค้า <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    placeholder="เช่น คุณสมศักดิ์ หรือ ร้านกาแฟสุขใจ"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-2xs"
                  />
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              {/* 2. Customer Phone */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  เบอร์โทรศัพท์ <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="tel"
                    required
                    placeholder="เช่น 081-234-5678"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-2xs"
                  />
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              {/* Strict Real-Time Duplicate Detection Banner */}
              {duplicateCheck.hasExactDuplicate && (() => {
                const exact = duplicateCheck.exactMatches[0];
                return (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
                    <div className="flex items-start gap-2 text-rose-800">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold">
                          พบข้อมูลลูกค้านี้ในระบบแล้ว (ชื่อร้านและเบอร์โทรซ้ำ)
                        </p>
                        <p className="text-[11px] text-rose-700 mt-0.5 leading-relaxed">
                          ไม่สามารถบันทึกซ้ำได้: <span className="font-bold">{exact.name}</span>
                          {exact.phone ? ` • ${exact.phone}` : ''}
                          {exact.routeName ? ` • สาย ${exact.routeName}` : ''}
                        </p>
                        {exact.address && (
                          <p className="text-[11px] text-rose-600/90 mt-0.5 line-clamp-1">
                            {exact.address}
                          </p>
                        )}
                      </div>
                    </div>
                    {!editingId && canEditCustomer && (
                      <button
                        type="button"
                        onClick={() => handleEditClick(exact)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>เปิดแก้ไขข้อมูลลูกค้านี้แทน</span>
                      </button>
                    )}
                  </div>
                );
              })()}

              {!duplicateCheck.hasExactDuplicate && duplicateCheck.hasPartialDuplicate && (() => {
                const partialItems = [
                  ...duplicateCheck.nameOnlyMatches.map((c) => ({ customer: c, reason: 'ชื่อร้านซ้ำ' })),
                  ...duplicateCheck.phoneOnlyMatches.map((c) => ({ customer: c, reason: 'เบอร์โทรซ้ำ' })),
                ];
                return (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5">
                    <div className="flex items-start gap-2 text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold">
                          พบข้อมูลลูกค้าที่อาจซ้ำกันในระบบ ({partialItems.length} รายการ)
                        </p>
                        <p className="text-[11px] text-amber-800/90 mt-0.5">
                          กรุณาตรวจสอบว่าไม่ใช่ร้านเดิมก่อนบันทึก หากเป็นร้านเดิมให้กดแก้ไขรายการเดิมแทน
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5 max-h-32 overflow-y-auto pr-0.5">
                      {partialItems.slice(0, 3).map(({ customer: dup, reason }) => (
                        <div
                          key={`${dup.id}-${reason}`}
                          className="flex items-center justify-between gap-2 bg-white/90 border border-amber-200/80 rounded-lg px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-slate-900 truncate">
                                {dup.name}
                              </span>
                              <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                                {reason}
                              </span>
                            </div>
                            <p className="text-[10px] text-slate-500 truncate mt-0.5">
                              {dup.phone || '-'}
                              {dup.routeName ? ` · สาย ${dup.routeName}` : ''}
                            </p>
                          </div>
                          {!editingId && canEditCustomer && (
                            <button
                              type="button"
                              onClick={() => handleEditClick(dup)}
                              className="shrink-0 px-2 py-1 text-[10px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
                            >
                              แก้ไขรายการนี้
                            </button>
                          )}
                        </div>
                      ))}
                      {partialItems.length > 3 && (
                        <p className="text-[10px] text-amber-700 pl-1">
                          และอีก {partialItems.length - 3} รายการที่คล้ายกัน
                        </p>
                      )}
                    </div>

                    <label className="flex items-start gap-2 pt-1 border-t border-amber-200/80 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={confirmBranchDuplicate}
                        onChange={(e) => setConfirmBranchDuplicate(e.target.checked)}
                        className="mt-0.5 w-3.5 h-3.5 rounded border-amber-400 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                      <span className="text-[11px] font-semibold text-amber-950 leading-snug">
                        ยืนยันว่าเป็นคนละสาขา / ต้องการบันทึกเป็นข้อมูลลูกค้าใหม่
                      </span>
                    </label>
                  </div>
                );
              })()}

              {/* 3. Route */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  สายการเข้าเยี่ยม (Route) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <select
                    value={routeName}
                    onChange={(e) => handleRouteChange(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-2xs appearance-none"
                  >
                    <option value="" disabled>
                      {scopedRoutes.length === 0
                        ? '-- ยังไม่มีสายการเข้าเยี่ยมที่กำหนดให้คุณ --'
                        : '-- โปรดระบุสายการเข้าเยี่ยม --'}
                    </option>
                    {editingId && routeName && !scopedRoutes.some((r) => (r.id || r.name) === routeName) && (
                      <option value={routeName}>{routeName}</option>
                    )}
                    {scopedRoutes.map((r, idx) => (
                      <option key={`${r.id || r.name}-${idx}`} value={r.id || r.name}>
                        {r.id ? `${r.id} - ` : ''}{r.name}{r.salesrepName ? ` • ${r.salesrepName}` : ''}
                      </option>
                    ))}
                  </select>
                  <Navigation className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                </div>
                {!canViewAllRoutes && scopedRoutes.length === 0 && (
                  <p className="text-[11px] text-amber-600 mt-1">
                    ยังไม่มีสายการเข้าเยี่ยมที่ผูกกับบัญชีของคุณ กรุณาติดต่อผู้ดูแลระบบหรือผู้จัดการฝ่ายขาย
                  </p>
                )}
              </div>

              {/* 4. Address */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ที่อยู่จัดส่ง <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <textarea
                    rows={2}
                    required
                    placeholder="เลขที่ อาคาร ซอย ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด..."
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-2xs resize-none"
                  />
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              {/* 4.5 Logistics Metadata (รหัสลูกค้า / สถานที่ / ระยะทางขาเดียวสำหรับค่าเที่ยวรถร่วม) */}
              <div className="p-3 bg-slate-50/80 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    ข้อมูลระยะทางจัดส่ง (ใช้คำนวณค่าเที่ยวรถร่วม)
                  </span>
                  {(() => {
                    const km = Number(String(oneWayDistanceInput || '').replace(/,/g, '').trim());
                    return String(oneWayDistanceInput || '').trim() !== '' && Number.isFinite(km) && km > 0 ? (
                      <span className="text-[11px] font-semibold text-blue-700 tabular-nums">
                        ระยะไป-กลับอัตโนมัติ: {(km * 2).toLocaleString('en-US', { maximumFractionDigits: 2 })} กม.
                      </span>
                    ) : null;
                  })()}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      รหัสลูกค้า
                    </label>
                    <input
                      type="text"
                      placeholder="เช่น พส0101"
                      value={customerCode}
                      onChange={(e) => setCustomerCode(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      สถานที่ / เขต
                    </label>
                    <input
                      type="text"
                      placeholder="เช่น ประเวศ, บางปู"
                      value={locationArea}
                      onChange={(e) => setLocationArea(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      ระยะทางขาเดียว (กม.)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      placeholder="เช่น 28"
                      value={oneWayDistanceInput}
                      onChange={(e) => setOneWayDistanceInput(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-right font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* 5. Location Link */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">
                    ลิ้งก์โลเคชั่น (Google Maps Link) <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleCaptureGPS(false)}
                    disabled={isLocating}
                    className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-0.5 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Navigation className={`w-3 h-3 ${isLocating ? 'animate-spin' : ''}`} />
                    <span>{isLocating ? 'กำลังจับพิกัด...' : 'จับพิกัด GPS'}</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type="url"
                    required
                    placeholder="เช่น https://maps.app.goo.gl/... หรือ https://maps.google.com/?q=..."
                    value={mapsUrl}
                    onChange={(e) => setMapsUrl(e.target.value)}
                    className="w-full pl-9 pr-16 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all shadow-2xs"
                  />
                  <BrandLogo brand="google-maps" className="w-4 h-4 text-[#4285F4] absolute left-3 top-2.5 pointer-events-none" />

                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="absolute right-2 top-1.5 px-2 py-1 text-[10px] font-medium text-blue-700 bg-blue-100/80 hover:bg-blue-200 rounded-md flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>เปิดดู</span>
                    </a>
                  )}
                </div>
              </div>

              {/* 6. Storefront Photos (Required 1-3 photos, stored on Google Drive) */}
              <StorePhotoUploader
                photos={photoUrls}
                onChange={setPhotoUrls}
                storeName={name}
                maxPhotos={3}
                minPhotos={1}
                disabled={isSubmitting}
                sheetsConnected={sheetsConnected}
              />

              {/* Modal Actions */}
              <div className="pt-3 border-t border-slate-200/80 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleCloseFormModal}
                  disabled={isSubmitting}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    duplicateCheck.hasExactDuplicate ||
                    (duplicateCheck.hasPartialDuplicate && !confirmBranchDuplicate)
                  }
                  className={`inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-xl font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer ${
                    editingId
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
                      : 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/20'
                  } disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{uploadStatusText || 'กำลังบันทึก...'}</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{editingId ? 'บันทึกการแก้ไข' : 'บันทึกลงระบบ'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Storefront Photo Gallery Lightbox Modal */}
      {viewingGallery && viewingGallery.photos[viewingGallery.index] && (() => {
        const activePhoto = viewingGallery.photos[viewingGallery.index];
        const totalPhotos = viewingGallery.photos.length;
        return (
          <div
            onClick={() => setViewingGallery(null)}
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-xs animate-in fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-2xl w-full max-h-[90vh] bg-slate-950 rounded-2xl overflow-hidden shadow-2xl border border-white/15 flex flex-col"
            >
              {/* Lightbox Header */}
              <div className="px-4 py-3 bg-slate-950/95 border-b border-white/10 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-white truncate">
                    {viewingGallery.storeName}
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    รูปถ่ายหน้าร้านค้า {viewingGallery.index + 1} / {totalPhotos}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingGallery(null)}
                  aria-label="ปิดภาพขยาย"
                  className="p-1.5 bg-white/10 text-white rounded-full hover:bg-white/20 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Active Photo Viewer */}
              <div className="relative flex-1 bg-black flex items-center justify-center min-h-[260px] max-h-[65vh] overflow-hidden">
                {getDriveImageDisplayUrl(activePhoto, 1400) ? (
                  <img
                    key={activePhoto}
                    src={getDriveImageDisplayUrl(activePhoto, 1400)}
                    onError={(e) => handlePhotoImgError(e, activePhoto, 1400)}
                    alt={`${viewingGallery.storeName} รูปที่ ${viewingGallery.index + 1}`}
                    className="w-full h-full object-contain max-h-[65vh]"
                  />
                ) : (
                  <div className="text-slate-400 text-xs p-6">ไม่สามารถแสดงรูปภาพนี้ได้</div>
                )}

                {totalPhotos > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setViewingGallery((prev) =>
                          prev
                            ? {
                                ...prev,
                                index: (prev.index - 1 + prev.photos.length) % prev.photos.length,
                              }
                            : null
                        )
                      }
                      aria-label="รูปก่อนหน้า"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15 cursor-pointer"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setViewingGallery((prev) =>
                          prev ? { ...prev, index: (prev.index + 1) % prev.photos.length } : null
                        )
                      }
                      aria-label="รูปถัดไป"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15 cursor-pointer"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>

              {/* Footer: Thumbnail Switcher (when multiple photos) */}
              {totalPhotos > 1 && (
                <div className="p-3 bg-slate-950/95 border-t border-white/10 flex items-center justify-center gap-2">
                  {viewingGallery.photos.map((pUrl, pIdx) => {
                    const thumbSrc = getDriveImageDisplayUrl(pUrl, 200);
                    if (!thumbSrc) return null;
                    return (
                      <button
                        key={`lb-thumb-${pIdx}`}
                        type="button"
                        onClick={() =>
                          setViewingGallery((prev) => (prev ? { ...prev, index: pIdx } : null))
                        }
                        className={`w-11 h-11 rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                          pIdx === viewingGallery.index
                            ? 'border-blue-400 ring-2 ring-blue-400/40'
                            : 'border-white/15 opacity-60 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={thumbSrc}
                          onError={(e) => handlePhotoImgError(e, pUrl, 200)}
                          alt={`รูปย่อที่ ${pIdx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}
      {/* Delete Customer Confirmation Modal (Admin & Manager only) */}
      {canDeleteCustomer && deletingCustomer && onDeleteCustomer && (
        <div
          onClick={() => {
            if (!isDeleting) setDeletingCustomer(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-bold text-slate-900">
                    ยืนยันการลบข้อมูลลูกค้า
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    คุณต้องการลบลูกค้านี้{sheetsConnected ? 'ออกจากระบบและฐานข้อมูล Google Sheets' : 'ออกจากระบบ'} ใช่หรือไม่? การลบจะไม่สามารถกู้คืนได้
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setDeletingCustomer(null)}
                  aria-label="ปิดหน้าต่าง"
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="text-sm font-bold text-slate-900 break-words">
                  {deletingCustomer.name}
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                  {deletingCustomer.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 shrink-0" />
                      <span>{normalizeThaiPhone(deletingCustomer.phone)}</span>
                    </span>
                  )}
                  {deletingCustomer.routeName && (
                    <span className="inline-flex items-center gap-1 text-blue-700 font-medium">
                      <Navigation className="w-3 h-3 shrink-0" />
                      <span>{deletingCustomer.routeName}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setDeletingCustomer(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold text-xs sm:text-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={async () => {
                    const target = deletingCustomer;
                    setIsDeleting(true);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                    try {
                      const ok = await onDeleteCustomer(target);
                      if (ok) {
                        setDeletingCustomer(null);
                        setSuccessMsg(`ลบข้อมูลลูกค้า "${target.name}" ออกจากระบบเรียบร้อยแล้ว`);
                      } else {
                        setErrorMsg(`ไม่สามารถลบข้อมูลลูกค้า "${target.name}" ได้ กรุณาลองใหม่อีกครั้ง`);
                      }
                    } finally {
                      setIsDeleting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs sm:text-sm transition-colors shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isDeleting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>กำลังลบ...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      <span>ยืนยันลบลูกค้า</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
