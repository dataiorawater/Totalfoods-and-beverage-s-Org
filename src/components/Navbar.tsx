import React, { useState, useMemo, useRef } from 'react';
import { TotalEmblem } from './TotalLogo';
import {
  Plus,
  Download,
  Settings,
  Truck,
  BarChart3,
  ListOrdered,
  Users,
  RefreshCw,
  MapPin,
  Navigation,
  Wallet,
  X,
  ShieldCheck,
  CircleDollarSign,
  Wrench,
  Car,
  ChevronLeft,
  ChevronRight,
  Package,
  ClipboardList,
  ClipboardCheck,
  Map as MapIcon,
  Receipt,
  Warehouse,
  Store,
  Layers,
  History,
  MessageSquare,
} from 'lucide-react';
import { StaffUser, SheetsConfig, LineSettings, RoleDefinition } from '../types';
import {
  canAccessTab,
  getActiveRolesRegistry,
  hasPermission,
  shouldShowMobileBottomNav,
} from '../services/permissions';

export type NavTabId =
  | 'orders'
  | 'sales_billing'
  | 'dashboard'
  | 'customers'
  | 'checkin'
  | 'expenses'
  | 'users'
  | 'routes'
  | 'export'
  | 'new_order'
  | 'logistics_dashboard'
  | 'logistics'
  | 'driver_jobs'
  | 'driver_map'
  | 'driver_summary'
  | 'driver_expenses'
  | 'store_daily_stock'
  | 'store_warehouse_sales'
  | 'store_paper_purchase'
  | 'deposits'
  | 'hired_vehicles'
  | 'partner_trip_fees'
  | 'company_trip_fees'
  | 'hired_transfer_slips'
  | 'fleet_vehicles'
  | 'maintenance'
  | 'online_delivery'
  | 'online_customer_cases'
  | 'chat_lounge'
  | 'audit_log'
  | 'settings';

interface NavbarProps {
  activeTab: NavTabId;
  setActiveTab: (tab: NavTabId) => void;
  currentUser: StaffUser;
  onOpenNewOrder: () => void;
  onOpenNewCustomer?: () => void;
  onOpenRoleSwitcher: () => void;
  onOpenSettings?: () => void;
  onOpenUserManagement?: () => void;
  onOpenRouteManagement?: () => void;
  onLogout?: () => void;
  sheetsConfig?: SheetsConfig;
  lineSettings?: LineSettings;
  orderCount?: number;
  pendingBillingCount?: number;
  customerCount?: number;
  todaySalesAmount?: number;
  deliveryCount?: number;
  depositCount?: number;
  hiredVehicleCount?: number;
  fleetVehicleCount?: number;
  fleetAlertCount?: number;
  maintenanceCount?: number;
  isLoadingData?: boolean;
  onRefreshDatabase?: () => void;
  isMobileMenuOpen?: boolean;
  onSetMobileMenuOpen?: (open: boolean) => void;
  roleList?: RoleDefinition[];
}

interface NavItemConfig {
  key: string;
  sidebarId: string;
  tab?: NavTabId;
  onClick?: () => void;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  label: string;
  countText?: string;
  badgeCount?: number;
  alertTone?: 'neutral' | 'amber' | 'rose' | 'sky';
  showInMobileDrawer?: boolean;
}

interface NavGroupConfig {
  key: string;
  label: string;
  showDividerWhenCollapsed?: boolean;
  items: NavItemConfig[];
}

export const Navbar: React.FC<NavbarProps> = React.memo(({
  activeTab,
  setActiveTab,
  currentUser,
  onOpenNewOrder,
  onOpenSettings,
  sheetsConfig = {
    spreadsheetId: '',
    spreadsheetName: '',
    sheetName: 'รายการออเดอร์ (Orders)',
    spreadsheetUrl: '',
    autoSync: true,
  },
  orderCount = 0,
  pendingBillingCount = 0,
  customerCount = 0,
  todaySalesAmount = 0,
  deliveryCount = 0,
  depositCount = 0,
  hiredVehicleCount = 0,
  fleetVehicleCount = 0,
  fleetAlertCount = 0,
  maintenanceCount = 0,
  isLoadingData = false,
  onRefreshDatabase,
  isMobileMenuOpen: controlledMobileMenuOpen,
  onSetMobileMenuOpen,
  roleList,
}) => {
  const [internalMobileMenuOpen, setInternalMobileMenuOpen] = useState(false);
  const isMobileMenuOpen =
    controlledMobileMenuOpen !== undefined ? controlledMobileMenuOpen : internalMobileMenuOpen;
  const setIsMobileMenuOpen = (open: boolean) => {
    if (onSetMobileMenuOpen) {
      onSetMobileMenuOpen(open);
    } else {
      setInternalMobileMenuOpen(open);
    }
  };
  const drawerTouchStartXRef = useRef<number | null>(null);
  const drawerTouchStartYRef = useRef<number | null>(null);

  const handleDrawerTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    drawerTouchStartXRef.current = touch.clientX;
    drawerTouchStartYRef.current = touch.clientY;
  };

  const handleDrawerTouchEnd = (e: React.TouchEvent) => {
    const startX = drawerTouchStartXRef.current;
    const startY = drawerTouchStartYRef.current;
    drawerTouchStartXRef.current = null;
    drawerTouchStartYRef.current = null;
    const touch = e.changedTouches[0];
    if (startX === null || startY === null || !touch) return;

    const deltaX = touch.clientX - startX;
    const deltaY = Math.abs(touch.clientY - startY);
    if (Math.abs(deltaX) < 36 || Math.abs(deltaX) < deltaY * 1.2) return;

    if (!isMobileMenuOpen && deltaX > 36) {
      setIsMobileMenuOpen(true);
    } else if (isMobileMenuOpen && deltaX < -36) {
      setIsMobileMenuOpen(false);
    }
  };
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('iora_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapsed = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('iora_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const effectiveRoles = useMemo(
    () => (roleList && roleList.length > 0 ? roleList : getActiveRolesRegistry()),
    [roleList]
  );

  const canCreateOrder = hasPermission(currentUser, 'orders:create', effectiveRoles);
  const canManageSettings = hasPermission(currentUser, 'settings:manage', effectiveRoles);

  const navGroups = useMemo<NavGroupConfig[]>(() => {
    const allSalesItems: NavItemConfig[] = [
      {
        key: 'dashboard',
        sidebarId: 'sidebar-tab-dashboard',
        tab: 'dashboard',
        icon: BarChart3,
        title: `ยอดขายวันนี้ (฿${(todaySalesAmount ?? 0).toLocaleString()})`,
        label: 'ภาพรวมยอดขาย',
        countText: todaySalesAmount > 0 ? `฿${todaySalesAmount.toLocaleString()}` : undefined,
        alertTone: 'sky',
      },
      {
        key: 'orders',
        sidebarId: 'sidebar-tab-orders',
        tab: 'orders',
        icon: ListOrdered,
        title: `รายการออเดอร์ (${orderCount})`,
        label: 'รายการออเดอร์',
        countText: orderCount > 0 ? orderCount.toLocaleString() : undefined,
        badgeCount: orderCount,
        alertTone: 'neutral',
      },
      {
        key: 'customers',
        sidebarId: 'sidebar-tab-customers',
        tab: 'customers',
        icon: Users,
        title: customerCount > 0 ? `ข้อมูลลูกค้า (${customerCount})` : 'ข้อมูลลูกค้า',
        label: 'ข้อมูลลูกค้า',
        countText: customerCount > 0 ? customerCount.toLocaleString() : undefined,
        badgeCount: customerCount,
        alertTone: 'neutral',
      },
      {
        key: 'checkin',
        sidebarId: 'sidebar-tab-checkin',
        tab: 'checkin',
        icon: MapPin,
        title: 'เช็คอินร้านค้า',
        label: 'เช็คอินร้านค้า',
      },
      {
        key: 'expenses',
        sidebarId: 'sidebar-tab-expenses',
        tab: 'expenses',
        icon: Wallet,
        title: 'บันทึกค่าใช้จ่าย',
        label: 'บันทึกค่าใช้จ่าย',
      },
    ];

    const allLogisticsItems: NavItemConfig[] = [
      {
        key: 'logistics_dashboard',
        sidebarId: 'sidebar-tab-logistics-dashboard',
        tab: 'logistics_dashboard',
        icon: BarChart3,
        title: 'ภาพรวมการจัดส่ง',
        label: 'ภาพรวมการจัดส่ง',
      },
      {
        key: 'logistics',
        sidebarId: 'sidebar-tab-logistics',
        tab: 'logistics',
        icon: Truck,
        title: deliveryCount > 0 ? `จัดการแผนงานจัดส่ง (${deliveryCount})` : 'จัดการแผนงานจัดส่ง',
        label: 'แผนงานจัดส่ง',
        countText: deliveryCount > 0 ? deliveryCount.toLocaleString() : undefined,
        badgeCount: deliveryCount,
        alertTone: deliveryCount > 0 ? 'amber' : 'neutral',
      },
      {
        key: 'fleet_vehicles',
        sidebarId: 'sidebar-tab-fleet-vehicles',
        tab: 'fleet_vehicles',
        icon: Car,
        title:
          fleetAlertCount > 0
            ? `จัดการรถ (แจ้งเตือนภาษี/ประกัน ${fleetAlertCount} รายการ)`
            : fleetVehicleCount > 0
            ? `จัดการรถ (${fleetVehicleCount} คัน)`
            : 'จัดการรถ',
        label: 'จัดการรถ',
        countText:
          fleetAlertCount > 0
            ? `เตือน ${fleetAlertCount}`
            : fleetVehicleCount > 0
            ? fleetVehicleCount.toLocaleString()
            : undefined,
        badgeCount: fleetAlertCount > 0 ? fleetAlertCount : fleetVehicleCount,
        alertTone: fleetAlertCount > 0 ? 'rose' : 'neutral',
      },
      {
        key: 'maintenance',
        sidebarId: 'sidebar-tab-maintenance',
        tab: 'maintenance',
        icon: Wrench,
        title: maintenanceCount > 0 ? `บันทึกบำรุงรักษารถ (${maintenanceCount})` : 'บันทึกบำรุงรักษารถ',
        label: 'บำรุงรักษารถ',
        countText: maintenanceCount > 0 ? maintenanceCount.toLocaleString() : undefined,
        badgeCount: maintenanceCount,
        alertTone: 'neutral',
      },
    ];

    const allFinanceItems: NavItemConfig[] = [
      {
        key: 'sales_billing',
        sidebarId: 'sidebar-tab-sales-billing',
        tab: 'sales_billing',
        icon: Receipt,
        title:
          pendingBillingCount > 0
            ? `ออเดอร์ที่ต้องเปิดบิล (รอเปิดบิลวันนี้ ${pendingBillingCount} รายการ)`
            : 'ออเดอร์ที่ต้องเปิดบิล',
        label: 'ออเดอร์ที่ต้องเปิดบิล',
        countText: pendingBillingCount > 0 ? pendingBillingCount.toLocaleString() : undefined,
        badgeCount: pendingBillingCount > 0 ? pendingBillingCount : undefined,
        alertTone: pendingBillingCount > 0 ? 'amber' : 'neutral',
      },
      {
        key: 'hired_vehicles',
        sidebarId: 'sidebar-tab-hired-vehicles',
        tab: 'hired_vehicles',
        icon: CircleDollarSign,
        title: hiredVehicleCount > 0 ? `ค่าใช้จ่ายรถเงินสด (${hiredVehicleCount})` : 'ค่าใช้จ่ายรถเงินสด',
        label: 'ค่าใช้จ่ายรถเงินสด',
        countText: hiredVehicleCount > 0 ? hiredVehicleCount.toLocaleString() : undefined,
        badgeCount: hiredVehicleCount,
        alertTone: hiredVehicleCount > 0 ? 'amber' : 'neutral',
      },
      {
        key: 'partner_trip_fees',
        sidebarId: 'sidebar-tab-partner-trip-fees',
        tab: 'partner_trip_fees',
        icon: Truck,
        title: 'ค่าเที่ยวรถร่วม',
        label: 'ค่าเที่ยวรถร่วม',
      },
      {
        key: 'company_trip_fees',
        sidebarId: 'sidebar-tab-company-trip-fees',
        tab: 'company_trip_fees',
        icon: Car,
        title: 'ค่าเที่ยวรถบริษัท',
        label: 'ค่าเที่ยวรถบริษัท',
      },
      {
        key: 'hired_transfer_slips',
        sidebarId: 'sidebar-tab-hired-transfer-slips',
        tab: 'hired_transfer_slips',
        icon: Receipt,
        title: 'สลิปโอนรถเงินสด',
        label: 'สลิปโอนรถเงินสด',
      },
      {
        key: 'deposits',
        sidebarId: 'sidebar-tab-deposits',
        tab: 'deposits',
        icon: ShieldCheck,
        title: depositCount > 0 ? `จัดการเงินประกัน (${depositCount})` : 'จัดการเงินประกัน',
        label: 'จัดการเงินประกัน',
        countText: depositCount > 0 ? depositCount.toLocaleString() : undefined,
        badgeCount: depositCount,
        alertTone: 'neutral',
      },
    ];

    const allDriverItems: NavItemConfig[] = [
      {
        key: 'driver_jobs',
        sidebarId: 'sidebar-tab-driver-jobs',
        tab: 'driver_jobs',
        icon: ClipboardCheck,
        title: 'งานจัดส่งของฉัน (สำหรับคนขับออนไลน์)',
        label: 'งานจัดส่งของฉัน',
      },
      {
        key: 'driver_map',
        sidebarId: 'sidebar-tab-driver-map',
        tab: 'driver_map',
        icon: MapIcon,
        title: 'แผนที่ลูกค้าจัดส่งและลำดับจุดส่ง (สำหรับคนขับออนไลน์)',
        label: 'แผนที่ลูกค้า',
      },
      {
        key: 'driver_summary',
        sidebarId: 'sidebar-tab-driver-summary',
        tab: 'driver_summary',
        icon: BarChart3,
        title: 'สรุปผลการจัดส่งรายวัน (สำหรับคนขับออนไลน์)',
        label: 'สรุปผลการจัดส่ง',
      },
      {
        key: 'driver_expenses',
        sidebarId: 'sidebar-tab-driver-expenses',
        tab: 'driver_expenses',
        icon: Wallet,
        title: 'บันทึกค่าใช้จ่าย (สำหรับพนักงานขับรถ)',
        label: 'บันทึกค่าใช้จ่าย',
      },
    ];

    const allOnlineItems: NavItemConfig[] = [
      {
        key: 'online_delivery',
        sidebarId: 'sidebar-tab-online-delivery',
        tab: 'online_delivery',
        icon: Package,
        title: 'ข้อมูลการจัดส่ง',
        label: 'ข้อมูลการจัดส่ง',
      },
      {
        key: 'online_customer_cases',
        sidebarId: 'sidebar-tab-online-customer-cases',
        tab: 'online_customer_cases',
        icon: ClipboardList,
        title: 'บันทึกเคสลูกค้า',
        label: 'บันทึกเคสลูกค้า',
      },
    ];

    const allToolItems: NavItemConfig[] = [
      {
        key: 'users',
        sidebarId: 'sidebar-btn-users',
        tab: 'users',
        icon: Users,
        title: 'จัดการสิทธิ์ผู้ใช้งาน',
        label: 'สิทธิ์ผู้ใช้งาน',
      },
      {
        key: 'routes',
        sidebarId: 'sidebar-btn-routes',
        tab: 'routes',
        icon: Navigation,
        title: 'จัดการสายการเข้าเยี่ยม',
        label: 'สายการเข้าเยี่ยม',
      },
      {
        key: 'export',
        sidebarId: 'sidebar-btn-export',
        tab: 'export',
        icon: Download,
        title: 'ส่งออกรายงาน (Excel)',
        label: 'ส่งออกรายงาน',
      },
      {
        key: 'audit_log',
        sidebarId: 'sidebar-btn-audit-log',
        tab: 'audit_log',
        icon: History,
        title: 'ประวัติการใช้งานระบบ (Audit Log)',
        label: 'ประวัติการใช้งาน',
      },
      {
        key: 'settings',
        sidebarId: 'sidebar-btn-settings',
        tab: 'settings',
        icon: Settings,
        title: 'ตั้งค่าระบบ & เชื่อมต่อ',
        label: 'ตั้งค่าระบบ',
      },
    ];

    const allStoreItems: NavItemConfig[] = [
      {
        key: 'store_daily_stock',
        sidebarId: 'sidebar-tab-store-daily-stock',
        tab: 'store_daily_stock',
        icon: Warehouse,
        title: 'นับสต๊อครายวัน',
        label: 'นับสต๊อครายวัน',
      },
      {
        key: 'store_warehouse_sales',
        sidebarId: 'sidebar-tab-store-warehouse-sales',
        tab: 'store_warehouse_sales',
        icon: Store,
        title: 'ขายหน้าโกดัง',
        label: 'ขายหน้าโกดัง',
      },
      {
        key: 'store_paper_purchase',
        sidebarId: 'sidebar-tab-store-paper-purchase',
        tab: 'store_paper_purchase',
        icon: Layers,
        title: 'รับซื้อกระดาษรองน้ำ',
        label: 'รับซื้อกระดาษรองน้ำ',
      },
    ];

    const allLoungeItems: NavItemConfig[] = [
      {
        key: 'chat_lounge',
        sidebarId: 'sidebar-tab-chat-lounge',
        tab: 'chat_lounge',
        icon: MessageSquare,
        title: 'ห้องแชทกลางและเปิดเพลงพร้อมกัน',
        label: 'ห้องแชทและเพลง',
      },
    ];

    const isItemPermitted = (item: NavItemConfig): boolean => {
      if (item.tab) return canAccessTab(currentUser, item.tab, effectiveRoles);
      if (item.key === 'settings') return canManageSettings;
      return true;
    };

    const salesItems = allSalesItems.filter(isItemPermitted);
    const logisticsItems = allLogisticsItems.filter(isItemPermitted);
    const financeItems = allFinanceItems.filter(isItemPermitted);
    const onlineItems = allOnlineItems.filter(isItemPermitted);
    const driverItems = allDriverItems.filter(isItemPermitted);
    const storeItems = allStoreItems.filter(isItemPermitted);
    const loungeItems = allLoungeItems.filter(isItemPermitted);
    const toolItems = allToolItems.filter(isItemPermitted);

    const groups: NavGroupConfig[] = [];
    const pushGroup = (key: string, label: string, items: NavItemConfig[]) => {
      if (items.length === 0) return;
      groups.push({
        key,
        label,
        showDividerWhenCollapsed: groups.length > 0,
        items,
      });
    };

    pushGroup('sales', 'เมนูงานขาย', salesItems);
    pushGroup('logistics', 'เมนูโลจิสติกส์', logisticsItems);
    pushGroup('finance', 'เมนูการเงิน-ค่าใช้จ่าย', financeItems);
    pushGroup('store', 'เมนูสโตร์', storeItems);
    pushGroup('online', 'เมนูแอดมินออนไลน์', onlineItems);
    pushGroup('driver', 'เมนูพนักงานขับรถ', driverItems);
    pushGroup('lounge', 'เมนูสื่อสารทีม', loungeItems);
    pushGroup('tools', 'เมนูการจัดการ', toolItems);

    return groups;
  }, [
    currentUser,
    effectiveRoles,
    canManageSettings,
    customerCount,
    orderCount,
    pendingBillingCount,
    todaySalesAmount,
    deliveryCount,
    depositCount,
    hiredVehicleCount,
    fleetVehicleCount,
    fleetAlertCount,
    maintenanceCount,
    onOpenSettings,
  ]);

  const showMobileBottomNav = useMemo(
    () => shouldShowMobileBottomNav(currentUser),
    [currentUser]
  );

  // Build adaptive mobile bottom navigation based on user's actual permitted tabs
  const hasFullSalesMobileBar = useMemo(
    () =>
      canAccessTab(currentUser, 'dashboard', effectiveRoles) &&
      canAccessTab(currentUser, 'orders', effectiveRoles) &&
      canAccessTab(currentUser, 'checkin', effectiveRoles) &&
      canAccessTab(currentUser, 'customers', effectiveRoles) &&
      canAccessTab(currentUser, 'expenses', effectiveRoles),
    [currentUser, effectiveRoles]
  );

  const DRIVER_TAB_KEYS: NavTabId[] = ['driver_jobs', 'driver_map', 'driver_summary', 'driver_expenses'];
  const isDriverActiveTab = DRIVER_TAB_KEYS.includes(activeTab);

  const driverMobileBottomItems = useMemo(() => {
    const driverGroup = navGroups.find((g) => g.key === 'driver');
    return driverGroup ? driverGroup.items.filter((i) => Boolean(i.tab)) : [];
  }, [navGroups]);

  const useDriverMobileBar =
    driverMobileBottomItems.length > 0 &&
    (isDriverActiveTab ||
      navGroups.every((g) => g.key === 'driver'));

  const dynamicMobileBottomItems = useMemo(() => {
    if (!showMobileBottomNav) return [] as NavItemConfig[];
    if (useDriverMobileBar) return driverMobileBottomItems.slice(0, 4);
    if (hasFullSalesMobileBar) return [] as NavItemConfig[];
    const flatTabItems = navGroups.flatMap((g) => g.items).filter((i) => Boolean(i.tab));
    return flatTabItems.slice(0, 5);
  }, [showMobileBottomNav, useDriverMobileBar, driverMobileBottomItems, hasFullSalesMobileBar, navGroups]);

  const mobileShortLabelMap: Record<string, string> = {
    dashboard: 'ยอดขาย',
    orders: 'ออเดอร์',
    sales_billing: 'เปิดบิล',
    customers: 'ลูกค้า',
    checkin: 'เช็คอิน',
    expenses: 'ค่าใช้จ่าย',
    logistics_dashboard: 'สรุปจัดส่ง',
    logistics: 'แผนจัดส่ง',
    driver_jobs: 'งานของฉัน',
    driver_map: 'แผนที่',
    driver_summary: 'สรุปผล',
    driver_expenses: 'ค่าใช้จ่าย',
    store_daily_stock: 'นับสต๊อค',
    store_warehouse_sales: 'ขายโกดัง',
    store_paper_purchase: 'กระดาษรองน้ำ',
    fleet_vehicles: 'จัดการรถ',
    deposits: 'เงินประกัน',
    hired_vehicles: 'รถจ้าง',
    partner_trip_fees: 'เที่ยวรถร่วม',
    company_trip_fees: 'เที่ยวรถบริษัท',
    hired_transfer_slips: 'สลิปโอนรถเงินสด',
    maintenance: 'ซ่อมบำรุง',
    online_delivery: 'จัดส่งออนไลน์',
    online_customer_cases: 'เคสลูกค้า',
    chat_lounge: 'ห้องแชท',
    export: 'ส่งออก',
    routes: 'สายเยี่ยม',
    users: 'ผู้ใช้งาน',
    audit_log: 'ประวัติใช้งาน',
    settings: 'ตั้งค่า',
  };

  const getCountToneClass = (tone: NavItemConfig['alertTone'], isActive: boolean) => {
    if (isActive) return 'text-blue-100 font-semibold';
    if (tone === 'rose') return 'text-rose-400 font-semibold';
    if (tone === 'amber') return 'text-amber-400 font-semibold';
    if (tone === 'sky') return 'text-blue-300 font-medium';
    return 'text-slate-400 font-medium';
  };

  const renderDesktopItem = (item: NavItemConfig) => {
    const Icon = item.icon;
    const isActive = item.tab ? activeTab === item.tab : false;
    const handleClick = item.onClick || (item.tab ? () => setActiveTab(item.tab!) : undefined);

    return (
      <button
        key={item.key}
        id={item.sidebarId}
        onClick={handleClick}
        title={item.title}
        className={`${
          isSidebarCollapsed
            ? 'w-10 h-10 mx-auto justify-center p-0'
            : 'w-full justify-between px-3 py-2.5'
        } flex items-center rounded-xl text-[13px] transition-all duration-150 cursor-pointer group relative ${
          isActive
            ? 'bg-[#2563EB] text-white font-semibold shadow-sm shadow-blue-950/40'
            : 'text-slate-400 hover:text-white hover:bg-white/[0.06] font-medium'
        }`}
      >
        <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-3 min-w-0'}`}>
          <div className="relative flex items-center justify-center shrink-0">
            <Icon
              className={`w-[18px] h-[18px] transition-colors ${
                isActive ? 'text-white' : 'text-slate-400 group-hover:text-slate-200'
              }`}
            />
            {isSidebarCollapsed && item.badgeCount !== undefined && item.badgeCount > 0 && (
              <span
                className={`absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-semibold flex items-center justify-center leading-none text-white ${
                  item.alertTone === 'rose'
                    ? 'bg-rose-500'
                    : item.alertTone === 'amber'
                    ? 'bg-amber-500'
                    : 'bg-[#2563EB]'
                }`}
              >
                {item.badgeCount > 99 ? '99+' : item.badgeCount}
              </span>
            )}
          </div>
          {!isSidebarCollapsed && (
            <span className="truncate leading-snug">{item.label}</span>
          )}
        </div>

        {!isSidebarCollapsed && item.countText && (
          <span className={`text-[11px] tabular-nums shrink-0 ml-2 ${getCountToneClass(item.alertTone, isActive)}`}>
            {item.countText}
          </span>
        )}
      </button>
    );
  };

  const renderMobileDrawerItem = (item: NavItemConfig) => {
    const Icon = item.icon;
    const isActive = item.tab ? activeTab === item.tab : false;
    const handleClick = () => {
      if (item.onClick) {
        item.onClick();
      } else if (item.tab) {
        setActiveTab(item.tab);
      }
      setIsMobileMenuOpen(false);
    };

    return (
      <button
        key={item.key}
        onClick={handleClick}
        className={`w-full min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
          isActive
            ? 'bg-[#2563EB] text-white font-semibold'
            : 'text-slate-300 hover:text-white hover:bg-white/[0.06] font-medium'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <Icon className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
          <span className="truncate">{item.label}</span>
        </div>
        {item.countText && (
          <span className={`text-xs tabular-nums shrink-0 ml-2 ${getCountToneClass(item.alertTone, isActive)}`}>
            {item.countText}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      {/* =========================================================================
          1. DESKTOP LEFT SIDEBAR (Style 3: Obsidian Midnight Navy + Royal Blue)
         ========================================================================= */}
      <aside
        className={`hidden lg:flex ${
          isSidebarCollapsed ? 'w-[76px]' : 'w-60 xl:w-[252px]'
        } h-screen sticky top-0 bg-[#0F172A] text-slate-200 border-r border-slate-800/80 flex-col shrink-0 z-30 select-none transition-[width] duration-200 ease-in-out`}
      >
        {/* Collapse / Expand Toggle */}
        <button
          id="sidebar-btn-toggle-collapse"
          type="button"
          onClick={toggleSidebarCollapsed}
          title={isSidebarCollapsed ? 'แสดงแถบเมนูเต็ม' : 'ย่อแถบเมนู'}
          aria-label={isSidebarCollapsed ? 'แสดงแถบเมนูเต็ม' : 'ย่อแถบเมนู'}
          aria-expanded={!isSidebarCollapsed}
          className="absolute -right-3 top-7 z-40 w-6 h-6 rounded-full bg-[#1E293B] border border-slate-700 shadow-sm text-slate-300 hover:text-white hover:bg-[#2563EB] hover:border-[#2563EB] active:scale-95 flex items-center justify-center transition-all cursor-pointer"
        >
          {isSidebarCollapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Brand Mark */}
        <div
          className={
            isSidebarCollapsed
              ? 'px-0 pt-5 pb-4 flex flex-col items-center'
              : 'px-5 pt-5 pb-4'
          }
        >
          <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-3'}`}>
            <div
              className={`${
                isSidebarCollapsed ? 'w-10 h-10' : 'w-9 h-9'
              } rounded-xl bg-white flex items-center justify-center overflow-hidden p-0.5 shrink-0 shadow-xs`}
              title="TOTAL Solution"
            >
              <TotalEmblem className="w-full h-full shrink-0" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[15px] tracking-tight text-white leading-none truncate">
                  TOTAL Solution
                </div>
                <p className="text-[11px] text-slate-400 mt-1 truncate">
                  Foods &amp; Beverage
                </p>
              </div>
            )}
          </div>

          {/* Primary Action Button (Crisp White Contrast on Obsidian Rail) */}
          {canCreateOrder && (
            <div className={isSidebarCollapsed ? 'mt-4 flex justify-center w-full' : 'mt-5'}>
              <button
                id="sidebar-btn-new-order"
                onClick={onOpenNewOrder}
                title="ลงออเดอร์ใหม่"
                className={`${
                  isSidebarCollapsed
                    ? 'w-10 h-10 p-0 rounded-xl'
                    : 'w-full py-2.5 px-3.5 rounded-xl gap-2'
                } flex items-center justify-center bg-white hover:bg-slate-100 active:scale-[0.98] text-[#0F172A] font-semibold text-[13px] transition-all cursor-pointer shadow-xs ${
                  activeTab === 'new_order' ? 'ring-2 ring-[#3B82F6] ring-offset-2 ring-offset-[#0F172A]' : ''
                }`}
              >
                <Plus className="w-4 h-4 shrink-0 text-[#2563EB]" />
                {!isSidebarCollapsed && <span>ลงออเดอร์ใหม่</span>}
              </button>
            </div>
          )}
        </div>

        {/* Scrollable Navigation Groups */}
        <div
          className={`flex-1 overflow-y-auto overflow-x-hidden sidebar-scrollbar ${
            isSidebarCollapsed ? 'px-0 py-2 space-y-3 items-center' : 'px-3 py-2 space-y-5'
          } flex flex-col`}
        >
          {navGroups.map((group) => (
            <div key={group.key} className="w-full">
              {isSidebarCollapsed ? (
                group.showDividerWhenCollapsed && <div className="w-8 border-t border-white/[0.08] mx-auto mb-3" />
              ) : (
                <div className="px-3 mb-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {group.label}
                  </span>
                </div>
              )}

              <nav className={isSidebarCollapsed ? 'flex flex-col items-center space-y-1.5' : 'space-y-1'}>
                {group.items.map(renderDesktopItem)}
              </nav>
            </div>
          ))}
        </div>

        {/* Subtle Footer Sync Utility */}
        {sheetsConfig?.spreadsheetId && onRefreshDatabase && (
          <div className={`${isSidebarCollapsed ? 'px-0 py-3 flex justify-center' : 'p-3.5'} border-t border-white/[0.08]`}>
            <button
              id={isSidebarCollapsed ? 'sidebar-btn-refresh-db-collapsed' : 'sidebar-btn-refresh-db'}
              type="button"
              onClick={onRefreshDatabase}
              disabled={isLoadingData}
              title={isLoadingData ? 'กำลังซิงค์ฐานข้อมูล...' : 'รีเฟรชฐานข้อมูล'}
              className={`${
                isSidebarCollapsed ? 'w-10 h-10 p-0 justify-center' : 'w-full py-2 px-3 justify-between'
              } flex items-center rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-50`}
            >
              <span className="inline-flex items-center gap-2 truncate">
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoadingData ? 'animate-spin text-[#3B82F6]' : 'text-slate-400'}`} />
                {!isSidebarCollapsed && (
                  <span className="truncate">{isLoadingData ? 'กำลังซิงค์ข้อมูล...' : 'รีเฟรชฐานข้อมูล'}</span>
                )}
              </span>
              {!isSidebarCollapsed && (
                <span className="text-[10px] text-slate-500 shrink-0">Sheets</span>
              )}
            </button>
          </div>
        )}
      </aside>

      {/* =========================================================================
          2. MOBILE BOTTOM NAVIGATION BAR (Only for Pre-Order/Motocycle Sales & Supervisors and Drivers)
         ========================================================================= */}
      {showMobileBottomNav && (
      <nav
        aria-label="แถบเมนูหลักด้านล่าง"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0F172A]/95 backdrop-blur-md gpu-layer border-t border-slate-800 px-1.5 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_-6px_rgba(15,23,42,0.35)]"
      >
        {hasFullSalesMobileBar && !useDriverMobileBar ? (
          <div className="grid grid-cols-5 items-center">
            <button
              id="mobile-tab-dashboard"
              onClick={() => setActiveTab('dashboard')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 py-1 px-1 rounded-xl text-[10px] transition-colors cursor-pointer ${
                activeTab === 'dashboard' ? 'text-white font-semibold' : 'text-slate-400 font-medium'
              }`}
            >
              <BarChart3 className={`w-4.5 h-4.5 ${activeTab === 'dashboard' ? 'text-[#3B82F6]' : ''}`} />
              <span>ยอดขาย</span>
            </button>

            <button
              id="mobile-tab-orders"
              onClick={() => setActiveTab('orders')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 py-1 px-1 rounded-xl text-[10px] transition-colors cursor-pointer ${
                activeTab === 'orders' || activeTab === 'new_order'
                  ? 'text-white font-semibold'
                  : 'text-slate-400 font-medium'
              }`}
            >
              <ListOrdered
                className={`w-4.5 h-4.5 ${
                  activeTab === 'orders' || activeTab === 'new_order' ? 'text-[#3B82F6]' : ''
                }`}
              />
              <span>ออเดอร์</span>
            </button>

            <button
              id="mobile-tab-checkin"
              onClick={() => setActiveTab('checkin')}
              className="flex flex-col items-center -mt-5 cursor-pointer"
            >
              <div
                className={`w-11 h-11 rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow-md shadow-blue-950/40 border-2 border-[#0F172A] active:scale-95 transition-all ${
                  activeTab === 'checkin' ? 'ring-2 ring-[#3B82F6]/70' : ''
                }`}
              >
                <MapPin className="w-5 h-5" />
              </div>
              <span
                className={`text-[9px] mt-0.5 transition-colors ${
                  activeTab === 'checkin'
                    ? 'font-semibold text-white'
                    : 'font-semibold text-slate-200'
                }`}
              >
                เช็คอิน
              </span>
            </button>

            <button
              id="mobile-tab-customers"
              onClick={() => setActiveTab('customers')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 py-1 px-1 rounded-xl text-[10px] transition-colors cursor-pointer ${
                activeTab === 'customers' ? 'text-white font-semibold' : 'text-slate-400 font-medium'
              }`}
            >
              <Users className={`w-4.5 h-4.5 ${activeTab === 'customers' ? 'text-[#3B82F6]' : ''}`} />
              <span>ลูกค้า</span>
            </button>

            <button
              id="mobile-tab-expenses"
              onClick={() => setActiveTab('expenses')}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-1 py-1 px-1 rounded-xl text-[10px] transition-colors cursor-pointer ${
                activeTab === 'expenses' ? 'text-white font-semibold' : 'text-slate-400 font-medium'
              }`}
            >
              <Wallet className={`w-4.5 h-4.5 ${activeTab === 'expenses' ? 'text-[#3B82F6]' : ''}`} />
              <span>ค่าใช้จ่าย</span>
            </button>
          </div>
        ) : (
          <div
            className={`grid items-center gap-0.5 ${
              dynamicMobileBottomItems.length === 1
                ? 'grid-cols-1'
                : dynamicMobileBottomItems.length === 2
                ? 'grid-cols-2'
                : dynamicMobileBottomItems.length === 3
                ? 'grid-cols-3'
                : dynamicMobileBottomItems.length === 5
                ? 'grid-cols-5'
                : 'grid-cols-4'
            }`}
          >
            {dynamicMobileBottomItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.tab === activeTab ||
                (item.tab === 'orders' && activeTab === 'new_order');
              return (
                <button
                  key={item.key}
                  id={`mobile-tab-${item.key}`}
                  onClick={() => item.tab && setActiveTab(item.tab)}
                  className={`relative min-h-[52px] flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-[11px] leading-none transition-colors active:scale-[0.97] cursor-pointer ${
                    isActive
                      ? 'text-white font-bold bg-white/[0.08]'
                      : 'text-slate-400 hover:text-slate-200 font-medium'
                  }`}
                >
                  {isActive && (
                    <span className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2.5px] rounded-full bg-[#3B82F6]" />
                  )}
                  <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-[#3B82F6]' : ''}`} />
                  <span className="truncate max-w-full">
                    {mobileShortLabelMap[item.key] || item.label}
                  </span>
                  {item.badgeCount !== undefined && item.badgeCount > 0 && item.alertTone !== 'neutral' && (
                    <span
                      className={`absolute top-1 right-2 min-w-[15px] h-[15px] px-1 rounded-full text-white text-[9px] font-semibold flex items-center justify-center leading-none ${
                        item.alertTone === 'rose' ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    >
                      {item.badgeCount > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </nav>
      )}

      {/* MOBILE SIDEBAR MENU: Backdrop + Smooth Slide-Out Left Drawer with Edge Pull-Tab ("ติ่งขอบจอ") */}
      <div
        aria-hidden={!isMobileMenuOpen}
        onClick={() => setIsMobileMenuOpen(false)}
        className={`lg:hidden fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] transition-opacity duration-300 ${
          isMobileMenuOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      />

      <div
        role="dialog"
        aria-modal={isMobileMenuOpen}
        aria-label="เมนูเพิ่มเติม"
        onTouchStart={handleDrawerTouchStart}
        onTouchEnd={handleDrawerTouchEnd}
        className={`lg:hidden fixed inset-y-0 left-0 w-[82vw] max-w-[320px] transition-transform duration-300 ease-out will-change-transform ${
          isMobileMenuOpen ? 'z-50 translate-x-0' : 'z-40 -translate-x-full'
        }`}
      >
        {/* Protruding Left-Edge Pull Tab ("ติ่งขอบจอ") */}
        <button
          id="mobile-edge-more-tab"
          type="button"
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          aria-expanded={isMobileMenuOpen}
          aria-label={isMobileMenuOpen ? 'ซ่อนเมนูเพิ่มเติม' : 'เปิดเมนูเพิ่มเติม'}
          title={isMobileMenuOpen ? 'ซ่อนเมนูเพิ่มเติม' : 'เปิดเมนูเพิ่มเติม'}
          className={`absolute left-full top-1/2 -translate-y-1/2 flex flex-col items-center justify-center gap-1 w-8 py-3 px-0.5 rounded-r-2xl border border-l-0 transition-all duration-200 cursor-pointer select-none touch-pan-y active:scale-95 ${
            isMobileMenuOpen
              ? 'bg-[#0F172A] text-white border-slate-700 shadow-[6px_0_20px_-4px_rgba(15,23,42,0.55)]'
              : 'bg-[#0F172A]/90 hover:bg-[#0F172A] text-slate-100 border-slate-700/90 shadow-[4px_0_16px_-2px_rgba(15,23,42,0.4)] backdrop-blur-md'
          }`}
        >
          <span
            className={`w-1 h-4 rounded-full transition-colors ${
              isMobileMenuOpen ? 'bg-slate-500' : 'bg-[#3B82F6]'
            }`}
          />
          {isMobileMenuOpen ? (
            <ChevronLeft className="w-4 h-4 text-slate-200 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#60A5FA] shrink-0" />
          )}
          <span className="text-[9px] font-semibold leading-none tracking-tight text-slate-200">
            {isMobileMenuOpen ? 'ปิด' : 'เมนู'}
          </span>
        </button>

        {/* Drawer Panel */}
        <div
          aria-hidden={!isMobileMenuOpen}
          className={`bg-[#0F172A] text-slate-200 w-full h-full shadow-2xl border-r border-slate-800 flex flex-col overflow-hidden ${
            isMobileMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between sticky top-0 bg-[#0F172A] z-10">
            <h2 className="text-base font-semibold text-white">
              {showMobileBottomNav ? 'เมนูเพิ่มเติม' : 'เมนูระบบ'}
            </h2>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              aria-label="ปิดเมนู"
              tabIndex={isMobileMenuOpen ? 0 : -1}
              className="p-2 text-slate-400 hover:text-white hover:bg-white/[0.08] rounded-full transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-4 overflow-y-auto sidebar-scrollbar space-y-5 pb-[max(2rem,env(safe-area-inset-bottom))]">
            {canCreateOrder && (
              <button
                type="button"
                onClick={() => {
                  onOpenNewOrder();
                  setIsMobileMenuOpen(false);
                }}
                tabIndex={isMobileMenuOpen ? 0 : -1}
                className="w-full py-2.5 px-3.5 rounded-xl bg-white hover:bg-slate-100 text-[#0F172A] font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#2563EB]" />
                <span>ลงออเดอร์ใหม่</span>
              </button>
            )}

            {navGroups.map((group) => {
              if (group.items.length === 0) return null;

              return (
                <div key={group.key}>
                  <div className="px-3.5 mb-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {group.label}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {group.items.map(renderMobileDrawerItem)}
                  </div>
                </div>
              );
            })}

            {sheetsConfig?.spreadsheetId && onRefreshDatabase && (
              <div className="pt-3 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    onRefreshDatabase();
                    setIsMobileMenuOpen(false);
                  }}
                  disabled={isLoadingData}
                  tabIndex={isMobileMenuOpen ? 0 : -1}
                  className="w-full py-2.5 bg-white/[0.08] hover:bg-white/[0.12] rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#3B82F6] ${isLoadingData ? 'animate-spin' : ''}`} />
                  <span>{isLoadingData ? 'กำลังซิงค์ฐานข้อมูล...' : 'รีเฟรชฐานข้อมูล'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
});
