import React, { useState, useMemo, useRef, useEffect } from 'react';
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
  Gauge,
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
  Moon,
  Sun,
  Radio,
  Briefcase,
  ArrowLeftRight,
  ArrowUpDown,
  Building2,
  Tag,
} from 'lucide-react';
import { StaffUser, SheetsConfig, RoleDefinition } from '../types';
import {
  canAccessTab,
  getActiveRolesRegistry,
  hasPermission,
} from '../services/permissions';

export type NavTabId =
  | 'orders'
  | 'sales_billing'
  | 'customer_receivables'
  | 'dashboard'
  | 'customers'
  | 'customer_map'
  | 'checkin'
  | 'sales_mileage'
  | 'expenses'
  | 'users'
  | 'warehouses'
  | 'routes'
  | 'export'
  | 'new_order'
  | 'logistics_dashboard'
  | 'logistics'
  | 'logistics_sales'
  | 'logistics_online'
  | 'driver_jobs'
  | 'driver_map'
  | 'driver_summary'
  | 'driver_expenses'
  | 'store_inventory'
  | 'store_daily_stock'
  | 'store_warehouse_sales'
  | 'store_paper_purchase'
  | 'store_transfers'
  | 'cashvan'
  | 'cashvan_promotions'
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
  | 'location_tracking'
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
  pendingTransferCount?: number;
  isLoadingData?: boolean;
  onRefreshDatabase?: () => void;
  isMobileMenuOpen?: boolean;
  onSetMobileMenuOpen?: (open: boolean) => void;
  roleList?: RoleDefinition[];
  isDarkMode?: boolean;
  onToggleDarkMode?: () => void;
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
  pendingTransferCount = 0,
  isLoadingData = false,
  onRefreshDatabase,
  isMobileMenuOpen: controlledMobileMenuOpen,
  onSetMobileMenuOpen,
  roleList,
  isDarkMode = false,
  onToggleDarkMode,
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

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.sidebarCollapsed = isSidebarCollapsed ? 'true' : 'false';
    }
  }, [isSidebarCollapsed]);

  const toggleSidebarCollapsed = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.sidebarCollapsed = next ? 'true' : 'false';
      }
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
        key: 'sales_mileage',
        sidebarId: 'sidebar-tab-sales-mileage',
        tab: 'sales_mileage',
        icon: Gauge,
        title: 'บันทึกเลขไมล์',
        label: 'บันทึกเลขไมล์',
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
        key: 'logistics_sales',
        sidebarId: 'sidebar-tab-logistics-sales',
        tab: 'logistics_sales',
        icon: Briefcase,
        title: deliveryCount > 0 ? `แผนจัดส่งงานเซลล์ (${deliveryCount})` : 'แผนจัดส่งงานเซลล์',
        label: 'แผนจัดส่งงานเซลล์',
        countText: deliveryCount > 0 ? deliveryCount.toLocaleString() : undefined,
        badgeCount: deliveryCount,
        alertTone: deliveryCount > 0 ? 'amber' : 'neutral',
      },
      {
        key: 'logistics_online',
        sidebarId: 'sidebar-tab-logistics-online',
        tab: 'logistics_online',
        icon: Truck,
        title: 'แผนจัดส่งออนไลน์',
        label: 'แผนจัดส่งออนไลน์',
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
        key: 'customer_receivables',
        sidebarId: 'sidebar-tab-customer-receivables',
        tab: 'customer_receivables',
        icon: Wallet,
        title: 'ยอดค้างชำระลูกค้า (Pre-Order & Motocycle)',
        label: 'ยอดค้างชำระลูกค้า',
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
        key: 'warehouses',
        sidebarId: 'sidebar-btn-warehouses',
        tab: 'warehouses',
        icon: Building2,
        title: 'จัดการคลังสินค้า (เพิ่ม/แก้ไขสาขาและพิกัดคลัง)',
        label: 'จัดการคลังสินค้า',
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
        key: 'cashvan_promotions',
        sidebarId: 'sidebar-btn-cashvan-promotions',
        tab: 'cashvan_promotions',
        icon: Tag,
        title: 'จัดการเซ็ตโปรโมชั่น (หน่วยรถขายเงินสด)',
        label: 'เซ็ตโปรโมชั่น',
      },
      {
        key: 'customer_map',
        sidebarId: 'sidebar-tab-customer-map',
        tab: 'customer_map',
        icon: MapIcon,
        title: 'แผนที่ลูกค้า (รวมหมุดแยกสีตามสายวิ่งและเซลล์)',
        label: 'แผนที่ลูกค้า',
      },
      {
        key: 'location_tracking',
        sidebarId: 'sidebar-btn-location-tracking',
        tab: 'location_tracking',
        icon: Radio,
        title: 'ติดตามโลเคชั่นพนักงานแบบเรียลไทม์และเส้นทางย้อนหลัง',
        label: 'ติดตามโลเคชั่น',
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
        key: 'store_inventory',
        sidebarId: 'sidebar-tab-store-inventory',
        tab: 'store_inventory',
        icon: ArrowUpDown,
        title: 'รับเข้า–จ่ายออก & สต๊อค (Inbound / Outbound)',
        label: 'รับเข้า–จ่ายออก',
      },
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
      {
        key: 'store_transfers',
        sidebarId: 'sidebar-tab-store-transfers',
        tab: 'store_transfers',
        icon: ArrowLeftRight,
        title:
          pendingTransferCount > 0
            ? `โอนย้ายระหว่างคลัง (รอตรวจรับ ${pendingTransferCount} ใบ)`
            : 'โอนย้ายสินค้าระหว่างคลัง (2 ขั้นตอน)',
        label: 'โอนย้ายระหว่างคลัง',
        countText: pendingTransferCount > 0 ? `รับ ${pendingTransferCount}` : undefined,
        badgeCount: pendingTransferCount > 0 ? pendingTransferCount : undefined,
        alertTone: pendingTransferCount > 0 ? 'amber' : 'neutral',
      },
    ];

    const allCashvanItems: NavItemConfig[] = [
      {
        key: 'cashvan',
        sidebarId: 'sidebar-tab-cashvan',
        tab: 'cashvan',
        icon: Truck,
        title: 'หน่วยรถขายเงินสด (เบิกขึ้นรถ · ขายหน้ารถ · คืนคลัง)',
        label: 'หน่วยรถขายเงินสด',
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
    const cashvanItems = allCashvanItems.filter(isItemPermitted);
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
    pushGroup('cashvan', 'หน่วยรถขายเงินสด', cashvanItems);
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
    pendingTransferCount,
    onOpenSettings,
  ]);

  // Mobile navigation exclusively uses the left slide-out sidebar drawer.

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
            : 'w-full justify-between px-3 py-2'
        } flex items-center rounded-[10px] text-[13px] transition-all duration-150 cursor-pointer group relative ${
          isActive
            ? 'bg-white/[0.14] text-white font-semibold shadow-2xs ring-1 ring-white/15'
            : 'text-blue-100/75 hover:text-white hover:bg-white/[0.08] font-medium'
        }`}
      >
        {isActive && !isSidebarCollapsed && (
          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-[#C98A2E]" />
        )}
        <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-2.5 min-w-0'}`}>
          <div className="relative flex items-center justify-center shrink-0">
            <Icon
              className={`w-[17px] h-[17px] transition-colors ${
                isActive ? 'text-[#E6B86A]' : 'text-blue-200/70 group-hover:text-white'
              }`}
            />
            {isSidebarCollapsed && item.badgeCount !== undefined && item.badgeCount > 0 && (
              <span
                className={`absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-semibold flex items-center justify-center leading-none text-white ${
                  item.alertTone === 'rose'
                    ? 'bg-rose-500'
                    : item.alertTone === 'amber'
                    ? 'bg-[#C98A2E]'
                    : 'bg-[#1D5297]'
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
        className={`relative w-full min-h-[42px] flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] text-[13px] transition-colors cursor-pointer ${
          isActive
            ? 'bg-white/[0.14] text-white font-semibold ring-1 ring-white/15'
            : 'text-blue-100/85 hover:text-white hover:bg-white/[0.08] font-medium'
        }`}
      >
        {isActive && (
          <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 rounded-r-full bg-[#C98A2E]" />
        )}
        <div className="flex items-center gap-2.5 min-w-0">
          <Icon className={`w-[17px] h-[17px] shrink-0 ${isActive ? 'text-[#E6B86A]' : 'text-blue-200/75'}`} />
          <span className="whitespace-nowrap">{item.label}</span>
        </div>
        {item.countText && (
          <span className={`text-[11px] tabular-nums shrink-0 ${getCountToneClass(item.alertTone, isActive)}`}>
            {item.countText}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      {/* =========================================================================
          1. DESKTOP LEFT SIDEBAR (Executive Navy #12376A & Warm Amber Gold #C98A2E)
         ========================================================================= */}
      <aside
        className={`hidden lg:flex ${
          isSidebarCollapsed ? 'w-[76px]' : 'w-60 xl:w-[252px]'
        } h-screen sticky top-0 ${
          isDarkMode
            ? 'bg-[#0A1A32] border-[#1B3152]'
            : 'bg-[#12376A] border-[#0C2952]'
        } text-slate-200 border-r flex-col shrink-0 z-[4000] select-none transition-[width,background-color] duration-200 ease-in-out`}
      >
        {/* Collapse / Expand Toggle */}
        <button
          id="sidebar-btn-toggle-collapse"
          type="button"
          onClick={toggleSidebarCollapsed}
          title={isSidebarCollapsed ? 'แสดงแถบเมนูเต็ม' : 'ย่อแถบเมนู'}
          aria-label={isSidebarCollapsed ? 'แสดงแถบเมนูเต็ม' : 'ย่อแถบเมนู'}
          aria-expanded={!isSidebarCollapsed}
          className="absolute -right-3 top-7 z-[4001] w-6 h-6 rounded-full bg-[#12376A] border border-[#C98A2E]/60 shadow-sm text-blue-100 hover:text-white hover:bg-[#C98A2E] hover:border-[#C98A2E] active:scale-95 flex items-center justify-center transition-all cursor-pointer"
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
              data-keep-light="true"
              className={`${
                isSidebarCollapsed ? 'w-10 h-10' : 'w-9 h-9'
              } rounded-xl bg-white flex items-center justify-center overflow-hidden p-0.5 shrink-0 shadow-xs ring-1 ring-[#C98A2E]/35`}
              title="TOTAL Solution"
            >
              <TotalEmblem className="w-full h-full shrink-0" />
            </div>
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-[15px] tracking-tight text-white leading-none truncate">
                  TOTAL Solution
                </div>
                <p className="text-[11px] text-[#E6B86A] mt-1 truncate font-medium">
                  Foods &amp; Beverage
                </p>
              </div>
            )}
          </div>

          {/* Primary Action Button */}
          {canCreateOrder && (
            <div className={isSidebarCollapsed ? 'mt-4 flex justify-center w-full' : 'mt-5'}>
              <button
                id="sidebar-btn-new-order"
                data-keep-light="true"
                onClick={onOpenNewOrder}
                title="ลงออเดอร์ใหม่"
                className={`${
                  isSidebarCollapsed
                    ? 'w-10 h-10 p-0 rounded-xl'
                    : 'w-full py-2.5 px-3.5 rounded-[10px] gap-2'
                } flex items-center justify-center bg-white hover:bg-[#F8FAFC] active:scale-[0.98] text-[#12376A] font-semibold text-[13px] transition-all cursor-pointer shadow-[0_1px_2px_rgba(0,0,0,0.18)] ${
                  activeTab === 'new_order' ? 'ring-2 ring-[#C98A2E] ring-offset-2 ring-offset-[#12376A]' : ''
                }`}
              >
                <Plus className="w-4 h-4 shrink-0 text-[#1D5297]" />
                {!isSidebarCollapsed && <span data-keep-light="true" className="text-[#12376A]">ลงออเดอร์ใหม่</span>}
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
                group.showDividerWhenCollapsed && <div className="w-8 border-t border-white/[0.12] mx-auto mb-3" />
              ) : (
                <div className="px-3 mb-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/55">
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

        {/* Footer Utilities: Night Mode Switch + Sync Utility */}
        <div className={`${isSidebarCollapsed ? 'px-0 py-3 flex flex-col items-center gap-2' : 'p-3 space-y-1.5'} border-t border-white/[0.12]`}>
          {onToggleDarkMode && (
            <button
              id={isSidebarCollapsed ? 'sidebar-btn-theme-toggle-collapsed' : 'sidebar-btn-theme-toggle'}
              type="button"
              role="switch"
              aria-checked={isDarkMode}
              onClick={onToggleDarkMode}
              title={isDarkMode ? 'สลับเป็นโหมดกลางวัน' : 'สลับเป็นโหมดกลางคืน'}
              className={`${
                isSidebarCollapsed ? 'w-10 h-10 p-0 justify-center' : 'w-full py-2 px-3 justify-between'
              } flex items-center rounded-xl text-xs font-medium text-blue-100/90 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer`}
            >
              <span className="inline-flex items-center gap-2 truncate">
                {isDarkMode ? (
                  <Moon className="w-4 h-4 shrink-0 text-[#E6B86A]" />
                ) : (
                  <Sun className="w-4 h-4 shrink-0 text-[#E6B86A]" />
                )}
                {!isSidebarCollapsed && (
                  <span className="truncate">{isDarkMode ? 'โหมดกลางคืน' : 'โหมดกลางวัน'}</span>
                )}
              </span>
              {!isSidebarCollapsed && (
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    isDarkMode ? 'bg-[#C98A2E]' : 'bg-white/20'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      isDarkMode ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </span>
              )}
            </button>
          )}

          {sheetsConfig?.spreadsheetId && onRefreshDatabase && (
            <button
              id={isSidebarCollapsed ? 'sidebar-btn-refresh-db-collapsed' : 'sidebar-btn-refresh-db'}
              type="button"
              onClick={onRefreshDatabase}
              disabled={isLoadingData}
              title={isLoadingData ? 'กำลังซิงค์ฐานข้อมูล...' : 'รีเฟรชฐานข้อมูล'}
              className={`${
                isSidebarCollapsed ? 'w-10 h-10 p-0 justify-center' : 'w-full py-2 px-3 justify-between'
              } flex items-center rounded-xl text-xs font-medium text-blue-100/75 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-50`}
            >
              <span className="inline-flex items-center gap-2 truncate">
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoadingData ? 'animate-spin text-[#E6B86A]' : 'text-blue-200/75'}`} />
                {!isSidebarCollapsed && (
                  <span className="truncate">{isLoadingData ? 'กำลังซิงค์ข้อมูล...' : 'รีเฟรชฐานข้อมูล'}</span>
                )}
              </span>
              {!isSidebarCollapsed && (
                <span className="text-[10px] text-blue-200/50 shrink-0">Sheets</span>
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Mobile navigation exclusively uses the slide-out sidebar drawer below */}

      {/* MOBILE SIDEBAR MENU: Backdrop + Smooth Slide-Out Left Drawer with Edge Pull-Tab ("ติ่งขอบจอ") */}
      <div
        data-mobile-sidebar="true"
        aria-hidden={!isMobileMenuOpen}
        onClick={() => setIsMobileMenuOpen(false)}
        className={`lg:hidden fixed inset-0 h-[100dvh] z-[5000] bg-slate-950/60 backdrop-blur-[1px] transition-opacity duration-300 ${
          isMobileMenuOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
      />

      <div
        role="dialog"
        data-mobile-sidebar="true"
        aria-modal={isMobileMenuOpen}
        aria-label="เมนูเพิ่มเติม"
        onTouchStart={handleDrawerTouchStart}
        onTouchEnd={handleDrawerTouchEnd}
        className={`lg:hidden fixed top-0 bottom-0 left-0 h-[100dvh] min-h-[100dvh] w-fit min-w-[216px] max-w-[78vw] transition-transform duration-300 ease-out will-change-transform ${
          isMobileMenuOpen ? 'z-[5010] translate-x-0' : 'z-30 -translate-x-full'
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
              ? `${isDarkMode ? 'bg-[#0A1A32]' : 'bg-[#12376A]'} text-white border-[#C98A2E]/60 shadow-[6px_0_20px_-4px_rgba(18,55,106,0.55)]`
              : `${isDarkMode ? 'bg-[#0A1A32]/95' : 'bg-[#12376A]/95'} hover:bg-[#12376A] text-slate-100 border-[#C98A2E]/50 shadow-[4px_0_16px_-2px_rgba(18,55,106,0.4)] backdrop-blur-md`
          }`}
        >
          <span
            className={`w-1 h-4 rounded-full transition-colors ${
              isMobileMenuOpen ? 'bg-blue-200/50' : 'bg-[#C98A2E]'
            }`}
          />
          {isMobileMenuOpen ? (
            <ChevronLeft className="w-4 h-4 text-slate-200 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#E6B86A] shrink-0" />
          )}
          <span className="text-[9px] font-semibold leading-none tracking-tight text-slate-100">
            {isMobileMenuOpen ? 'ปิด' : 'เมนู'}
          </span>
        </button>

        {/* Drawer Panel — spans full top-to-bottom viewport height */}
        <div
          aria-hidden={!isMobileMenuOpen}
          className={`${
            isDarkMode ? 'bg-[#0A1A32] border-[#1B3152]' : 'bg-[#12376A] border-[#0C2952]'
          } text-slate-200 w-full h-full min-h-full shadow-2xl border-r flex flex-col overflow-hidden ${
            isMobileMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div
            className={`px-4 py-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] border-b border-white/[0.12] flex items-center justify-between gap-3 shrink-0 ${
              isDarkMode ? 'bg-[#0A1A32]' : 'bg-[#12376A]'
            } z-10`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                data-keep-light="true"
                className="w-7 h-7 rounded-lg bg-white flex items-center justify-center overflow-hidden p-0.5 shrink-0"
              >
                <TotalEmblem className="w-full h-full" />
              </div>
              <h2 className="text-sm font-semibold text-white whitespace-nowrap">เมนูระบบ</h2>
            </div>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              aria-label="ปิดเมนู"
              tabIndex={isMobileMenuOpen ? 0 : -1}
              className="p-1.5 text-blue-200 hover:text-white hover:bg-white/[0.1] rounded-full transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 px-3 py-3.5 overflow-y-auto sidebar-scrollbar space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {canCreateOrder && (
              <button
                type="button"
                data-keep-light="true"
                onClick={() => {
                  onOpenNewOrder();
                  setIsMobileMenuOpen(false);
                }}
                tabIndex={isMobileMenuOpen ? 0 : -1}
                className="w-full py-2.5 px-3.5 rounded-[10px] bg-white hover:bg-[#F8FAFC] text-[#12376A] font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
              >
                <Plus className="w-4 h-4 text-[#1D5297]" />
                <span data-keep-light="true" className="text-[#12376A]">ลงออเดอร์ใหม่</span>
              </button>
            )}

            {navGroups.map((group) => {
              if (group.items.length === 0) return null;

              return (
                <div key={group.key}>
                  <div className="px-3.5 mb-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-200/55">
                      {group.label}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {group.items.map(renderMobileDrawerItem)}
                  </div>
                </div>
              );
            })}

            <div className="pt-3 border-t border-white/[0.12] space-y-2">
              {onToggleDarkMode && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={isDarkMode}
                  onClick={onToggleDarkMode}
                  tabIndex={isMobileMenuOpen ? 0 : -1}
                  className="w-full py-2.5 px-3.5 bg-white/[0.08] hover:bg-white/[0.14] rounded-xl text-xs font-semibold text-white flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    {isDarkMode ? (
                      <Moon className="w-4 h-4 text-[#E6B86A]" />
                    ) : (
                      <Sun className="w-4 h-4 text-[#E6B86A]" />
                    )}
                    <span>{isDarkMode ? 'โหมดกลางคืน' : 'โหมดกลางวัน'}</span>
                  </span>
                  <span
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      isDarkMode ? 'bg-[#C98A2E]' : 'bg-white/25'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        isDarkMode ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </span>
                </button>
              )}

              {sheetsConfig?.spreadsheetId && onRefreshDatabase && (
                <button
                  type="button"
                  onClick={() => {
                    onRefreshDatabase();
                    setIsMobileMenuOpen(false);
                  }}
                  disabled={isLoadingData}
                  tabIndex={isMobileMenuOpen ? 0 : -1}
                  className="w-full py-2.5 bg-white/[0.08] hover:bg-white/[0.14] rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#E6B86A] ${isLoadingData ? 'animate-spin' : ''}`} />
                  <span>{isLoadingData ? 'กำลังซิงค์ฐานข้อมูล...' : 'รีเฟรชฐานข้อมูล'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
});
