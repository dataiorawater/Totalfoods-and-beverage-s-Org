
export interface Route {
  id: string;
  name: string;
  salesrepName?: string;
  salespersonId?: string;
  notes?: string;
  color?: string; // รหัสสีแสดงในปฏิทิน
  warehouseId?: string; // รหัสคลังสินค้าที่ดูแลสายวิ่งนี้ (ค่าเริ่มต้น WH-MAIN)
}

export interface DailyRouteSchedule {
  date: string; // 'YYYY-MM-DD'
  routeIds: string[]; // รายการรหัสสายที่วิ่งในวันนี้
  notes?: string; // บันทึกพิเศษประจำวัน
  assignedSales?: string; // เซลล์ที่รับผิดชอบเป็นพิเศษ
  additionalCustomerIds?: string[]; // ร้านค้าที่นัดพิเศษนอกสาย
  updatedAt?: string;
  updatedBy?: string; // ผู้ตั้งค่า/แก้ไขล่าสุด
  selfSwitchedRouteIds?: string[]; // รหัสสายที่พนักงานขายกดเปลี่ยนเอง (ใช้ตรวจสถานะเช็คอินไม่ตรงสาย)
  plannedRouteIdsBeforeSwitch?: string[]; // รหัสสายตามแผนเดิมก่อนพนักงานกดเปลี่ยนสายเอง
  warehouseId?: string;
}

export type RouteScheduleActionType =
  | 'set_daily'
  | 'update_daily'
  | 'batch_monthly'
  | 'clear_monthly'
  | 'reset_default'
  | 'sales_self_switch';

export interface RouteScheduleHistoryEntry {
  id: string;
  timestamp: string;
  targetDate: string; // YYYY-MM-DD หรือ YYYY-MM
  actionType: RouteScheduleActionType;
  changedBy: string;
  changedByRole: string;
  previousRouteIds: string[];
  previousRouteNames: string;
  newRouteIds: string[];
  newRouteNames: string;
  notes?: string;
}

export type OrderStatus = 'pending' | 'confirmed' | 'delivering' | 'completed' | 'cancelled';

export interface OrderItem {
  id: string;
  productId?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  unit?: string;
}

export interface FreebieItem {
  id: string;
  productId?: string;
  name: string;
  quantity: number;
  unit?: string;
  note?: string;
}

export interface CustomerLocation {
  address?: string;
  latitude?: number;
  longitude?: number;
  mapsUrl?: string;
}

export interface Customer {
  id?: string;
  name: string;
  phone: string;
  address: string;
  routeName?: string; // สายการเข้าเยี่ยม
  routeId?: string;
  salespersonName?: string;
  mapsUrl: string;
  latitude?: number;
  longitude?: number;
  updatedAt?: string;
  notes?: string;
  photoUrls?: string[]; // รูปถ่ายร้านค้าที่เก็บใน Google Drive (สูงสุด 3 รูป)
  customerCode?: string; // รหัสลูกค้า เช่น พส0101
  locationArea?: string; // สถานที่/เขตจัดส่ง เช่น ประเวศ, บางเมือง
  oneWayDistanceKm?: number; // ระยะทางขาเดียว (กม.) — ค่าเที่ยวรถร่วมจะคูณ 2 เป็นระยะไป-กลับอัตโนมัติ
  warehouseId?: string; // รหัสคลังสินค้าที่ดูแลลูกค้านี้ (ค่าเริ่มต้น WH-MAIN)
  sheetsRowIndex?: number;
  syncedToSheets?: boolean;
}

export type MultiDropPaymentMode = 'split' | 'lump_sum';

export interface OrderDeliveryStop {
  id: string;
  stopNumber: number; // ลำดับจุดส่ง 1, 2, 3...
  stopOrderNumber?: string; // รหัสจุดส่งในแผนจัดส่ง เช่น ORD-20261214-001-D1
  recipientName: string;
  recipientPhone: string;
  address: string;
  latitude?: number;
  longitude?: number;
  mapsUrl?: string;
  requestedDeliveryDate: string; // นัดส่งคนละวันได้ เช่น "2026-12-16" หรือ "2026-12-16 ช่วงเช้า (ก่อนเที่ยง)"
  items: OrderItem[];
  freebies?: FreebieItem[];
  collectAmount?: number; // ยอดเก็บเงิน ณ จุดนี้ (บาท)
  isPaymentCollector?: boolean; // true หากเป็นจุดเก็บเงิน
  note?: string;
  status?: OrderStatus;
  deliveryDriverName?: string;
  deliveryVehicle?: string;
  deliveryPlanDate?: string;
  isAssignedToTruck?: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  createdAt: string; // ISO string
  salespersonId: string;
  salespersonEmail?: string;
  salespersonName: string;
  customerName: string;
  customerPhone: string;
  items: OrderItem[];
  freebies?: FreebieItem[]; // รายการของแถม
  totalAmount: number;
  discount?: number;
  netAmount: number;
  note?: string;
  requestedDeliveryDate?: string; // วันที่ต้องการสินค้า / กำหนดส่ง
  paymentMethod: 'cash' | 'transfer' | 'credit';
  location: CustomerLocation;
  status: OrderStatus;
  syncedToSheets: boolean;
  sheetsRowIndex?: number | number[];
  requireTaxInvoice?: boolean; // ติ๊กเลือกออกใบกำกับภาษี
  taxInvoiceDetails?: TaxInvoiceDetails;
  updatedAt?: string;
  deliveryDriverId?: string;
  deliveryDriverName?: string;
  deliveryVehicle?: string;
  deliverySequence?: number;
  deliveryProofPhoto?: string;
  deliveryProofNote?: string;
  deliveredAt?: string;
  salesChannel?: SalesDivision; // ช่องทางงานขาย ('preorder' | 'motorcycle') สำหรับพนักงานที่ถือ 2 บทบาท
  billNumber?: string; // หมายเลขบิลสำหรับงานเซลล์และงานพ่วง
  deliveryPlanDate?: string; // วันที่ในแผนจัดส่ง (YYYY-MM-DD) จาก Total_DB_Online
  isAssignedToTruck?: boolean; // true เมื่อจัดลงรถในแผนจัดส่งแล้ว (ไม่ใช่ รอจัดแผน / งานพ่วงรอรับ)
  deliveryMode?: 'single' | 'multi_drop'; // ส่งจุดเดียว หรือ ส่งหลายจุด
  paymentCollectionMode?: MultiDropPaymentMode; // 'split' (แยกเก็บ) | 'lump_sum' (เก็บรวมจุดเดียว)
  lumpSumStopNumber?: number; // หมายเลขจุดส่งที่เก็บเงินรวมทั้งบิล (เมื่อเลือก lump_sum)
  deliveryStops?: OrderDeliveryStop[]; // รายการจุดส่งย่อยทั้งหมด (เมื่อ deliveryMode === 'multi_drop')
  warehouseId?: string; // รหัสคลังสินค้าที่รับผิดชอบออเดอร์นี้ (ค่าเริ่มต้น WH-MAIN)
}

export interface TaxInvoiceDetails {
  companyName?: string;
  taxId?: string; // เลขประจำตัวผู้เสียภาษีอากร 13 หลัก
  branchType?: 'headquarters' | 'branch'; // สำนักงานใหญ่ หรือ สาขา
  branchNumber?: string; // เลขที่สาขา เช่น 00001
  address?: string;
  phone?: string;
  email?: string;
  note?: string;
}

export interface StoreCheckIn {
  id: string;
  createdAt: string; // ISO string
  timestampStr: string; // e.g. 14/09/2026, 14:30:00
  customerId?: string;
  customerName?: string;
  storeName: string;
  customerPhone?: string;
  address?: string;
  salespersonId: string;
  salespersonName: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  mapsUrl: string;
  photoUrl: string; // Base64 or URL
  notes?: string;
  distanceMeters?: number;
  syncedToSheets?: boolean;
  isOffRoute?: boolean; // true เมื่อพนักงานกดเปลี่ยนสายเองและเช็คอินไม่ตรงสายตามแผนเดิม
  routeStatus?: string; // 'ตรงสาย' | 'เช็คอินไม่ตรงสาย'
  routeName?: string; // สายของร้านที่เข้าเช็คอิน
  scheduledRouteName?: string; // สายตามแผนเดิมของวันนั้น
  warehouseId?: string;
}

export type BuiltInStaffRole =
  | 'admin'
  | 'manager'
  | 'supervisor'
  | 'supervisor_preorder'
  | 'supervisor_motorcycle'
  | 'sales_preorder'
  | 'sales_motorcycle'
  | 'sales'
  | 'delivery'
  | 'driver'
  | 'online_admin'
  | 'store'
  | 'accounting'
  | 'viewer';

export type StaffRole = BuiltInStaffRole | (string & {});

export type SalesDivision = 'preorder' | 'motorcycle';

export type TeamGroup =
  | 'sales'
  | 'delivery'
  | 'online'
  | 'store'
  | 'accounting'
  | 'management'
  | 'general';

export type DataScope = 'own' | 'team' | 'all';
export type DataScopeKey = 'sales' | 'expenses';

export type RoleColorTone =
  | 'purple'
  | 'indigo'
  | 'teal'
  | 'blue'
  | 'cyan'
  | 'amber'
  | 'emerald'
  | 'rose'
  | 'slate';

export type PermissionKey =
  // 1. เมนูงานขาย (Sales)
  | 'dashboard:view'
  | 'orders:view'
  | 'orders:create'
  | 'orders:edit'
  | 'orders:delete'
  | 'orders:update_status'
  | 'customers:view'
  | 'customers:create'
  | 'customers:edit'
  | 'customers:delete'
  | 'checkin:view'
  | 'checkin:create'
  | 'checkin:edit'
  | 'expenses:view'
  | 'expenses:create'
  | 'expenses:edit'
  | 'expenses:delete'
  // 2. เมนูโลจิสติกส์ (Logistics)
  | 'logistics_dashboard:view'
  | 'logistics:view'
  | 'logistics:edit'
  | 'fleet_vehicles:view'
  | 'fleet_vehicles:edit'
  | 'fleet_vehicles:delete'
  | 'maintenance:view'
  | 'maintenance:edit'
  // 3. เมนูการเงิน-ค่าใช้จ่าย (Finance & Expenses)
  | 'sales_billing:view'
  | 'sales_billing:edit'
  | 'customer_receivables:view'
  | 'customer_receivables:collect'
  | 'hired_vehicles:view'
  | 'hired_vehicles:edit'
  | 'partner_trip_fees:view'
  | 'partner_trip_fees:edit'
  | 'company_trip_fees:view'
  | 'company_trip_fees:edit'
  | 'hired_transfer_slips:view'
  | 'hired_transfer_slips:edit'
  | 'hired_transfer_slips:delete'
  | 'deposits:view'
  | 'deposits:edit'
  // 4. เมนูสโตร์ (Store)
  | 'store_daily_stock:view'
  | 'store_daily_stock:edit'
  | 'store_warehouse_sales:view'
  | 'store_warehouse_sales:edit'
  | 'store_paper_purchase:view'
  | 'store_paper_purchase:edit'
  | 'store_inventory:view'
  | 'store_inventory:inbound'
  | 'store_inventory:outbound'
  | 'store_inventory:manage'
  | 'store_transfers:view'
  | 'store_transfers:create'
  | 'store_transfers:receive'
  // 5. เมนูแอดมินออนไลน์ (Online Admin)
  | 'online_delivery:view'
  | 'online_delivery:check'
  | 'online_customer_cases:view'
  | 'online_customer_cases:edit'
  | 'online_customer_cases:delete'
  // 6. เมนูพนักงานขับรถ (Driver)
  | 'driver_jobs:view'
  | 'driver_jobs:submit'
  | 'driver_jobs:view_all'
  | 'driver_map:view'
  | 'driver_summary:view'
  | 'driver_expenses:view'
  // 7. เมนูสื่อสารทีม (Team Lounge & Voice)
  | 'chat_lounge:view'
  | 'chat_lounge:voice'
  | 'chat_lounge:manage_rooms'
  | 'chat_lounge:request_music'
  | 'chat_lounge:control_music'
  | 'chat_lounge:moderate'
  // 8. เมนูหน่วยรถขายเงินสด (Cashvan)
  | 'cashvan:view'
  | 'cashvan:load'
  | 'cashvan:approve_stock'
  | 'cashvan:sell'
  | 'cashvan:promo_manage'
  | 'cashvan:close_day'
  | 'cashvan:approve_settlement'
  // 9. เมนูการจัดการ (System & Management)
  | 'users:manage'
  | 'warehouses:manage'
  | 'warehouses:switch_all'
  | 'routes:manage'
  | 'location_tracking:view'
  | 'export:run'
  | 'audit_log:view'
  | 'settings:manage';

export interface UserPermissionOverrides {
  grant?: PermissionKey[];
  revoke?: PermissionKey[];
  scopes?: Partial<Record<DataScopeKey, DataScope>>;
  allowedWarehouseIds?: string[]; // รายชื่อรหัสคลังที่อนุญาตให้มองเห็นและใช้งานได้หลายคลัง (สำหรับระดับหัวหน้างานขึ้นไป)
}

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  color: RoleColorTone;
  isSystem?: boolean;
  baseTeam: TeamGroup;
  permissions: PermissionKey[];
  scopes: Record<DataScopeKey, DataScope>;
  updatedAt?: string;
  sheetsRowIndex?: number;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  phone?: string;
  avatar?: string;
  position?: string;
  status?: 'active' | 'inactive';
  createdAt?: string;
  lastLogin?: string;
  password?: string;
  hasPassword?: boolean; // แสดงสถานะว่าตั้งรหัสผ่านใน Supabase แล้วโดยไม่ส่งค่าแฮชกลับมาที่เบราว์เซอร์
  permissionOverrides?: UserPermissionOverrides;
  teamGroup?: TeamGroup;
  secondaryRoles?: StaffRole[]; // บทบาทรอง / ตำแหน่งควบ เช่น หัวหน้างาน (Motocycle) ควบ พนักงานขาย (Pre-Order)
  activeSessionToken?: string; // โทเคนเซสชันล่าสุดสำหรับระบบป้องกันการล็อกอินซ้อนข้ามอุปกรณ์
  warehouseId?: string; // คลังสินค้าประจำตัวพนักงาน (ค่าเริ่มต้น WH-MAIN)
}

export type WarehouseColorTone =
  | 'navy'
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'purple'
  | 'rose'
  | 'teal'
  | 'slate';

export type WarehouseStatus = 'active' | 'inactive';

export interface WarehouseRecord {
  id: string; // e.g. 'WH-MAIN', 'WH-KKN', 'WH-CHB'
  code: string; // รหัสคลัง เช่น 'WH-MAIN', 'WH-02'
  name: string; // ชื่อเต็ม เช่น 'คลังหลัก (สำนักงานใหญ่)'
  shortName: string; // ชื่อย่อแสดงบนป้าย/Header เช่น 'คลังหลัก'
  address?: string;
  phone?: string;
  managerName?: string;
  lat?: number; // พิกัดจุดตั้งคลังสำหรับแผนที่จัดส่ง
  lng?: number;
  colorTone: WarehouseColorTone;
  isMain?: boolean; // คลังหลัก (ห้ามลบ)
  status: WarehouseStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type StockTransferStatus = 'in_transit' | 'completed' | 'cancelled';

export interface StockTransferItem {
  id: string;
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  sentQty: number;
  receivedQty?: number; // กรอกตอนปลายทางกดตรวจรับ (ค่าเริ่มต้นเท่ากับ sentQty)
  diffQty?: number; // receivedQty - sentQty
  note?: string;
}

export interface StockTransferRecord {
  id: string;
  transferNumber: string; // e.g. TRF-20261223-001
  transferDate: string; // YYYY-MM-DD
  fromWarehouseId: string;
  toWarehouseId: string;
  status: StockTransferStatus;
  items: StockTransferItem[];
  totalSentQty: number;
  totalReceivedQty?: number;
  vehiclePlate?: string;
  driverName?: string;
  dispatchNote?: string;
  createdByUserId: string;
  createdByName: string;
  dispatchedAt: string; // ISO timestamp
  receivedByUserId?: string;
  receivedByName?: string;
  receivedAt?: string; // ISO timestamp
  receiveNote?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  cancelReason?: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  price: number;
  unit: string;
  stock?: number;
  imageUrl?: string;
}

export interface LineSettings {
  enabled: boolean;
  token: string; // Line Notify Token or Channel Access Token
  webhookUrl: string; // Optional webhook URL (Make / Zapier / Google Cloud Function / custom)
  notifyOnNewOrder: boolean;
  notifyOnStatusChange: boolean;
}

export interface SheetsConfig {
  spreadsheetId: string;
  spreadsheetName: string;
  sheetName: string;
  spreadsheetUrl: string;
  gasUrl?: string;
  salesSpreadsheetId?: string;
  logisticsSpreadsheetId?: string;
  onlineOpsSpreadsheetId?: string;
  auditLogSpreadsheetId?: string;
  onlineSpreadsheetId?: string;
  onlinePhotoFolderId?: string;
  paymentProofPhotoFolderId?: string;
  storePhotoFolderId?: string;
  checkInPhotoFolderId?: string;
  publicTrackingBaseUrl?: string;
  requireDriverDailyMileage?: boolean;
  lastSyncTime?: string;
  autoSync: boolean;
}

export interface Expense {
  id: string;
  createdAt: string; // ISO string
  date: string; // YYYY-MM-DD
  salespersonId: string;
  salespersonName: string;
  expenseType: string; // ค่าน้ำมัน, ค่าทางด่วน, ฯลฯ
  amount: number;
  receiptUrl?: string; // Base64 or URL
  note?: string;
  status?: string;
  syncedToSheets?: boolean;
  startMileage?: number; // เลขไมล์ไป / เริ่มต้น (กม.)
  endMileage?: number; // เลขไมล์กลับ / สิ้นสุด (กม.)
  distance?: number; // ระยะทางที่เดินทาง (กม.) = endMileage - startMileage
  startMileagePhoto?: string; // รูปถ่ายหน้าปัดไมล์ไป
  endMileagePhoto?: string; // รูปถ่ายหน้าปัดไมล์กลับ
  warehouseId?: string;
}

export type DepositStatus = 'active' | 'refunded' | 'forfeited' | 'partial_refunded';

export interface DepositRecord {
  id: string;
  depositNumber: string; // e.g. DEP-2026-0001
  createdAt: string; // ISO string
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  customerAddress?: string;
  routeName?: string;
  itemType: string; // e.g. 'ถังน้ำ PC 18.9L', 'ตู้กดน้ำ', 'ลังบรรจุขวด'
  quantity: number; // จำนวนถัง/หน่วย
  unitPrice: number; // เงินประกันต่อหน่วย (บาท)
  totalAmount: number; // ยอดเงินประกันรวม (บาท)
  refundedAmount?: number; // ยอดเงินที่คืนแล้ว (บาท)
  deductedAmount?: number; // ยอดหักชำรุด/สูญหาย (บาท)
  status: DepositStatus; // 'active' | 'refunded' | 'forfeited' | 'partial_refunded'
  paymentMethod: 'cash' | 'transfer' | 'credit';
  slipPhotoUrl?: string; // รูปภาพสลิปหรือหลักฐาน
  receivedBy: string; // ชื่อผู้รับเงินประกัน
  receivedById?: string;
  refundedAt?: string; // วันที่คืนเงินประกัน
  refundedBy?: string; // ผู้ทำรายการคืน
  refundReason?: string; // หมายเหตุการคืน/หัก
  notes?: string;
  warehouseId?: string;
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export type PayoutStatus = 'pending' | 'paid';

export interface VehicleRateConfig {
  vehiclePlate: string;
  driverName?: string;
  driverPhone?: string;
  vehicleType?: string; // 'กระบะตอนเดียวตู้ทึบ', 'กระบะคอก', '4 ล้อใหญ่', 'รถร่วมบริการ'
  baseTripRate: number; // ค่าเที่ยวพื้นฐาน (บาท/เที่ยว) เช่น 700
  dropRate: number; // ค่าจุดส่ง (บาท/จุด) เช่น 25
  unitRate: number; // ค่าส่งตามหน่วย/ถัง (บาท/หน่วย) เช่น 3
  fuelAllowanceDefault: number; // ค่าน้ำมัน/เบี้ยเลี้ยงคงที่ (บาท) เช่น 200
  taxWithholdingPercent: number; // ภาษี ณ ที่จ่าย % เช่น 1 หรือ 3 หรือ 0
}

export interface HiredVehicleTripRecord {
  id: string;
  date: string; // YYYY-MM-DD
  vehiclePlate: string; // e.g. 1ฒศ-8899 (กระบะตู้ทึบ 1)
  vehicleType?: string;
  driverName: string;
  driverPhone?: string;
  routeName?: string;
  tripNumber?: number; // เที่ยวที่ 1, เที่ยวที่ 2
  orderIds?: string[];
  orderNumbers?: string[];
  customerNames?: string[];
  dropCount: number; // จำนวนจุดส่ง
  totalUnitsDelivered: number; // จำนวนถัง/แพ็คที่ส่ง
  baseTripRate: number; // ค่าเที่ยวพื้นฐาน (บาท)
  dropRate: number; // อัตราต่อจุด (บาท)
  totalDropFee: number; // รวมค่าจุดส่ง (บาท) = dropCount * dropRate
  unitRate: number; // อัตราต่อหน่วย/ถัง (บาท)
  totalUnitFee: number; // รวมค่าส่งตามยอดถัง (บาท) = totalUnitsDelivered * unitRate
  fuelAllowance: number; // ค่าน้ำมัน/เบี้ยเลี้ยง (บาท)
  overtimeOrSpecialFee: number; // ค่าล่วงเวลา/ค่าเที่ยวพิเศษ (บาท)
  deductions: number; // หักค่าปรับ/สินค้าชำรุด/มัดจำ (บาท)
  deductionReason?: string;
  grossAmount: number; // ยอดรวมก่อนหักภาษี (บาท)
  taxWithholdingPercent: number; // ภาษี ณ ที่จ่าย % (เช่น 1% หรือ 3%)
  taxWithholdingAmount: number; // ยอดหักภาษี (บาท)
  netPayout: number; // ยอดจ่ายสุทธิ (บาท)
  payoutStatus: PayoutStatus; // 'pending' | 'paid'
  paidAt?: string; // วันที่ทำจ่าย
  paidBy?: string; // ผู้ทำรายการจ่าย
  paymentMethod?: 'transfer' | 'cash';
  paymentRef?: string; // เลขที่อ้างอิงโอนเงิน
  notes?: string;
  isCustomManual?: boolean; // บันทึกรอบวิ่งพิเศษ
  warehouseId?: string;
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export type MaintenanceCategory =
  | 'periodic_service'      // เช็คระยะตามรอบ (เช่น 10,000 / 20,000 / 50,000 กม.)
  | 'oil_change'            // เปลี่ยนถ่ายน้ำมันเครื่อง & ไส้กรอง
  | 'tires_brakes'          // ยางรถยนต์ & ระบบเบรก
  | 'battery_electrical'    // แบตเตอรี่ & ระบบไฟ
  | 'suspension_chassis'    // ช่วงล่าง / แหนบรับน้ำหนัก / โช้ค
  | 'cooling_aircon'        // ระบบระบายความร้อน & แอร์
  | 'emergency_repair'      // ซ่อมแซมฉุกเฉิน / ซ่อมเครื่องยนต์
  | 'inspection_tax'        // ตรวจ ตรอ. & ต่อภาษี/พ.ร.บ./ประกัน
  | 'other';                // อื่นๆ

export type MaintenanceStatus = 'completed' | 'in_progress' | 'scheduled';

export interface MaintenancePartItem {
  name: string;        // ชื่อรายการ/อะไหล่
  quantity: number;    // จำนวน
  unitPrice: number;   // ราคาต่อหน่วย (บาท)
  totalPrice: number;  // ราคารวม (บาท)
}

export interface VehicleMaintenanceRecord {
  id: string;                      // รหัสเอกสาร เช่น MNT-2026-0001
  date: string;                    // วันที่ทำรายการ (YYYY-MM-DD)
  vehiclePlate: string;            // ทะเบียนรถ เช่น 1ฒศ-8899
  vehicleType?: string;            // ประเภทรถ เช่น กระบะตู้ทึบ, กระบะคอก
  driverName?: string;             // ผู้รับผิดชอบรถ / คนขับ
  currentMileage: number;          // เลขไมล์ปัจจุบัน (กม.)
  serviceCategory: MaintenanceCategory;
  title: string;                   // ชื่องานบำรุงรักษา
  description?: string;            // รายละเอียดงานซ่อม/อาการ
  serviceCenter: string;           // ศูนย์บริการ / อู่ซ่อม
  invoiceNumber?: string;          // เลขที่ใบเสร็จ/ใบแจ้งหนี้
  costParts: number;               // ค่าอะไหล่ (บาท)
  costLabor: number;               // ค่าแรง (บาท)
  costOther?: number;              // ค่าใช้จ่ายอื่นๆ (บาท)
  totalCost: number;               // รวมทั้งสิ้น (บาท)
  status: MaintenanceStatus;       // 'completed' | 'in_progress' | 'scheduled'
  nextServiceMileage?: number;     // เลขไมล์นัดหมายครั้งต่อไป (กม.)
  nextServiceDate?: string;        // วันที่นัดหมายรอบถัดไป (YYYY-MM-DD)
  partsList?: MaintenancePartItem[]; // รายการอะไหล่ที่เปลี่ยน
  receiptPhotoUrl?: string;        // รูปภาพใบเสร็จ / รูปอะไหล่
  recordedBy: string;              // ผู้บันทึกข้อมูล
  recordedById?: string;
  notes?: string;                  // หมายเหตุเพิ่มเติม
  warehouseId?: string;
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export type VehicleOwnershipType = 'company' | 'hired' | 'cash';

export type FleetVehicleStatus = 'active' | 'maintenance' | 'inactive';

export type VehicleRouteRole = 'primary' | 'backup';

export interface FleetVehicle {
  id: string;
  plateNumber: string;            // ทะเบียนรถ เช่น 1ฒศ-8899
  province?: string;              // จังหวัดทะเบียนรถ
  ownershipType: VehicleOwnershipType; // 'company' (รถบริษัท) | 'hired' (รถร่วม) | 'cash' (รถเงินสด)
  vehicleType: string;            // ลักษณะตัวถัง เช่น กระบะตอนเดียวตู้ทึบ, กระบะคอก, 4 ล้อใหญ่
  brand: string;                  // ยี่ห้อ เช่น Toyota, Isuzu
  model: string;                  // รุ่นรถ เช่น Hilux Revo 2.4
  modelYear?: string;             // ปีรถ เช่น 2023 หรือ 2566
  color?: string;                 // สีรถ
  fuelType?: string;              // ประเภทเชื้อเพลิง เช่น ดีเซล, เบนซิน, EV
  status: FleetVehicleStatus;     // 'active' | 'maintenance' | 'inactive'
  driverName?: string;            // พนักงานขับรถประจำคัน
  driverPhone?: string;           // เบอร์โทรคนขับ
  bankName?: string;              // ชื่อธนาคาร (สำหรับทำจ่ายเงินค่ารถ)
  bankAccountNumber?: string;     // หมายเลขบัญชีธนาคาร
  currentMileage?: number;        // เลขไมล์ล่าสุด (กม.)
  taxExpiryDate?: string;         // วันหมดอายุภาษีรถยนต์ (YYYY-MM-DD)
  taxCost?: number;               // ค่าต่อภาษีล่าสุด (บาท)
  prbCompany?: string;            // บริษัท พ.ร.บ.
  prbPolicyNumber?: string;       // เลขที่กรมธรรม์ พ.ร.บ.
  prbExpiryDate?: string;         // วันหมดอายุ พ.ร.บ. (YYYY-MM-DD)
  prbCost?: number;               // ค่าเบี้ย พ.ร.บ. (บาท)
  insuranceCompany?: string;      // บริษัทประกันภัยภาคสมัครใจ
  insuranceType?: string;         // ประเภทประกัน เช่น ชั้น 1, ชั้น 2+, ชั้น 3+, ชั้น 3, ไม่มี
  insurancePolicyNumber?: string; // เลขที่กรมธรรม์ประกันภัย
  insuranceExpiryDate?: string;   // วันหมดอายุประกันภัย (YYYY-MM-DD)
  insuranceCost?: number;         // ค่าเบี้ยประกันภัย (บาท)
  photoUrls?: string[];           // ลิงก์รูปรถและภาพถ่ายเอกสารบน Google Drive
  notes?: string;                 // หมายเหตุเพิ่มเติม
  updatedAt?: string;             // วันเวลาที่อัปเดตล่าสุด (ISO)
  // เงื่อนไขกองทุนเงินประกันรถร่วม (รวมอยู่ในแท็บ FleetVehicles แท็บเดียว)
  depositEnabled?: boolean;       // เปิดบัญชีเงินประกันรถร่วมแล้วหรือไม่
  depositCode?: string;           // รหัสกองทุนอ้างอิงตารางหัก/เบิก เช่น V001
  depositStartDate?: string;      // วันที่เริ่มสะสมเงินประกัน (YYYY-MM-DD)
  depositMonthlyDeduction?: number; // อัตราหักสะสมต่อเดือน (บาท) default 2500
  depositTargetAmount?: number;   // วงเงินสะสมเป้าหมาย (บาท) default 30000
  depositStatus?: PartnerDepositStatus; // สถานะกองทุนเงินประกัน
  depositNotes?: string;          // หมายเหตุเฉพาะเรื่องเงินประกัน
  maxStopsPerDay?: number;        // ลิมิตจุดส่งสูงสุดต่อวัน (ค่าเริ่มต้น 45 จุด)
  maxPacksPerDay?: number;        // ลิมิตจำนวนแพคสูงสุดต่อวัน (ค่าเริ่มต้น 450 แพค)
  assignedRoutes?: string[];      // สายวิ่งประจำของรถคันนี้ (เลือกได้หลายสาย)
  assignedPostalCodes?: string[]; // รหัสไปรษณีย์ประจำเฉพาะเขต (5 หลัก)
  routeRole?: VehicleRouteRole;   // 'primary' (รถประจำสาย) | 'backup' (รถเสริม/ช่วยวิ่ง)
  warehouseId?: string;           // คลังสินค้าประจำรถคันนี้ (ค่าเริ่มต้น WH-MAIN)
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export type PartnerDepositStatus = 'กำลังหักเงิน' | 'ครบกำหนดหักแล้ว' | 'หยุดวิ่งงาน';

export interface PartnerDepositVehicle {
  vehicleId: string;              // รหัสรถ เช่น V001
  licensePlate: string;           // ทะเบียนรถร่วม
  driverName: string;             // ชื่อ-นามสกุล คนขับ
  phone: string;                  // เบอร์โทรศัพท์
  startDate: string;              // วันที่เริ่มสะสมเงินประกัน (YYYY-MM-DD)
  monthlyDeduction: number;       // อัตราหักสะสมต่อเดือน (บาท) default 2500
  targetAmount: number;           // วงเงินสะสมเป้าหมาย (บาท) default 30000
  status: PartnerDepositStatus;   // สถานะกองทุน
  notes?: string;                 // หมายเหตุเพิ่มเติม
  fleetVehicleId?: string;        // รหัสอ้างอิงจากเมนูจัดการรถ (FleetVehicle.id)
  warehouseId?: string;
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export interface PartnerDepositDeduction {
  deductionId: string;            // รหัสรายการหัก เช่น D0001
  vehicleId: string;              // อ้างอิง PartnerDepositVehicle.vehicleId
  monthYear: string;              // งวดเดือน/ปี เช่น 07/2026
  date: string;                   // วันที่บันทึกหัก (YYYY-MM-DD)
  amount: number;                 // จำนวนเงินที่หัก (บาท)
  notes?: string;                 // หมายเหตุ
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export interface PartnerDepositWithdrawal {
  withdrawalId: string;           // รหัสรายการเบิก เช่น W0001
  vehicleId: string;              // อ้างอิง PartnerDepositVehicle.vehicleId
  date: string;                   // วันที่เบิก (YYYY-MM-DD)
  amount: number;                 // จำนวนเงินที่เบิก (บาท)
  reason: string;                 // สาเหตุที่เบิก (เช่น ค่าซ่อมบำรุง/ยางแตก)
  notes?: string;                 // หมายเหตุเพิ่มเติม
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export type PartnerCompanyLoanStatus = 'กำลังผ่อนชำระ' | 'ชำระครบแล้ว' | 'ยกเลิก';

export type PartnerLoanOverflowMode = 'split_to_deposit' | 'loan_only';

export interface PartnerCompanyLoan {
  loanId: string;                 // รหัสสัญญาเงินกู้ เช่น L0001
  vehicleId: string;              // อ้างอิง PartnerDepositVehicle.vehicleId
  loanDate: string;               // วันที่กู้ยืม (YYYY-MM-DD)
  principalAmount: number;        // เงินต้นที่กู้ (บาท)
  interestAmount: number;         // ดอกเบี้ยรวม (บาท)
  totalRepayable: number;         // ยอดต้องคืนรวมทั้งหมด (principalAmount + interestAmount)
  monthlyInstallment?: number;    // ยอดหักแนะนำต่องวด (บาท)
  reason: string;                 // เหตุผลการกู้ เช่น ซ่อมบำรุงรถใหญ่, ต่อประกัน
  status: PartnerCompanyLoanStatus; // สถานะสัญญา
  notes?: string;                 // หมายเหตุเพิ่มเติม
  createdBy?: string;             // ผู้บันทึกสัญญา
  createdAt?: string;             // วันเวลาที่สร้าง (ISO)
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export interface PartnerLoanRepayment {
  repaymentId: string;            // รหัสรายการชำระ เช่น LR0001
  loanId: string;                 // อ้างอิง PartnerCompanyLoan.loanId
  vehicleId: string;              // อ้างอิง PartnerDepositVehicle.vehicleId
  monthYear: string;              // งวดเดือน/ปี เช่น 07/2026
  date: string;                   // วันที่หักชำระ (YYYY-MM-DD)
  amount: number;                 // จำนวนเงินที่ตัดชำระเงินกู้ (บาท)
  linkedDeductionId?: string;     // รหัสรายการหักประกันที่เชื่อมโยง (กรณีแบ่งยอดงวดปิดหนี้)
  notes?: string;                 // หมายเหตุเพิ่มเติม
  syncedToSheets?: boolean;
  sheetsRowIndex?: number;
}

export interface PartnerCompanyLoanSummary extends PartnerCompanyLoan {
  totalRepaid: number;            // ยอดชำระคืนแล้วสะสม
  remainingBalance: number;       // ยอดเงินกู้คงเหลือของสัญญานี้
  repaymentPercentage: number;    // เปอร์เซ็นต์การชำระคืน (0 - 100)
  effectiveStatus: PartnerCompanyLoanStatus; // สถานะจริงคำนวณจากยอดคงเหลือ
}

export interface PartnerDepositVehicleSummary extends PartnerDepositVehicle {
  totalDeductions: number;        // ยอดหักสมทบสะสมรวม
  totalWithdrawals: number;       // ยอดเบิกจ่ายรวม
  currentBalance: number;         // ยอดคงเหลือสุทธิ (totalDeductions - totalWithdrawals)
  remainingAmount: number;        // ยอดที่ยังต้องหักเพิ่มเพื่อให้ครบเป้าหมาย
  deductionPercentage: number;    // เปอร์เซ็นต์ความคืบหน้า (0 - 100)
  loans: PartnerCompanyLoanSummary[]; // รายการสัญญาเงินกู้ทั้งหมดของรถคันนี้ (เรียง FIFO เก่า -> ใหม่)
  activeLoansCount: number;       // จำนวนสัญญาเงินกู้ที่ยังผ่อนชำระค้างอยู่
  totalLoanPrincipal: number;     // เงินต้นกู้รวมทั้งหมด (ไม่รวมสัญญาที่ยกเลิก)
  totalLoanInterest: number;      // ดอกเบี้ยรวมทั้งหมด (ไม่รวมสัญญาที่ยกเลิก)
  totalLoanRepayable: number;     // ยอดต้องคืนรวมทั้งหมด (ไม่รวมสัญญาที่ยกเลิก)
  totalLoanRepaid: number;        // ยอดชำระคืนเงินกู้รวมทั้งหมด
  remainingLoanBalance: number;   // ยอดหนี้เงินกู้คงเหลือรวมทั้งหมด
  loanRepaymentPercentage: number; // เปอร์เซ็นต์การชำระคืนเงินกู้รวม (0 - 100)
}

export interface OnlineDeliveryRecord {
  uid: string;
  sheetTab: string;
  rowNumber: number;
  jobId: string;
  jobType: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  district: string;
  customerNote: string;
  sku: string;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalQty: number;
  purchaseDateRaw: string;
  purchaseDateDisplay: string;
  driver: string;
  driverName: string;
  driverPhone: string;
  status: string;
  driverNote: string;
  deliveredTimeDisplay: string;
  deliveredDateDisplay?: string;
  deliveredDateIso?: string; // YYYY-MM-DD (CE, Asia/Bangkok) for accurate period filtering
  deliveryLocation: string;
  photoReceipt: string;
  photoProduct: string;
  photoLocation: string;
  checkedStatus: string;
}

export type CompletedJobWhtPercent = 0 | 1 | 3;

export type WaterSizeKey = '350ml' | '600ml' | '1500ml';

export type HiredSkuMappingConfig = Partial<Record<WaterSizeKey, string>>;

export interface CompletedJobsRateConfig {
  globalRatePerPack: number;
  globalWhtPercent: CompletedJobWhtPercent;
  driverRates: Record<string, number>;
  driverWht: Record<string, CompletedJobWhtPercent>;
  rowRateOverrides: Record<string, number>;
  skuMapping?: HiredSkuMappingConfig;
}

export interface CompletedJobExpenseRow {
  seq: number;
  record: OnlineDeliveryRecord;
  deliveredDateDisplay: string;
  deliveredDateIso: string;
  deliveredTimeOnly: string;
  assigneeName: string;
  assigneeKey: string;
  driverPlate: string;
  customerName: string;
  orderNumber: string;
  locationText: string;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalPacks: number;
  ratePerPack: number;
  rateSource: 'row' | 'driver' | 'global';
  totalFreight: number;
  whtPercent: CompletedJobWhtPercent;
  whtSource: 'driver' | 'global';
  whtAmount: number;
  netPayable: number;
  isChecked: boolean;
}

export interface CompletedJobDriverSummary {
  assigneeKey: string;
  assigneeName: string;
  driverPlate: string;
  driverPhone: string;
  jobCount: number;
  checkedCount: number;
  uncheckedCount: number;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalPacks: number;
  totalFreight: number;
  whtAmount: number;
  netPayable: number;
  configuredRate?: number;
  configuredWht?: CompletedJobWhtPercent;
  rows: CompletedJobExpenseRow[];
}

export interface OnlineDeliveryTabSummary {
  name: string;
  rowCount: number;
}

export interface OnlineDeliveryDataset {
  spreadsheetId: string;
  tabs: OnlineDeliveryTabSummary[];
  records: OnlineDeliveryRecord[];
  driverCount?: number;
  fetchedAt: string;
}

export type OnlineDeliveryPhotoKey = 'receipt' | 'product' | 'location';

export interface OnlineDeliveryPhotoSlotResult {
  key: OnlineDeliveryPhotoKey;
  rawPath: string;
  status: 'found' | 'not_found' | 'empty' | 'upload_error' | 'direct_url' | 'error';
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  webViewLink?: string;
  previewUrl?: string;
  thumbnailUrl?: string;
  fullUrl?: string;
  dataUrl?: string;
  error?: string;
}

export interface ResolvedOnlineDeliveryPhotos {
  rootFolderId: string;
  receipt: OnlineDeliveryPhotoSlotResult;
  product: OnlineDeliveryPhotoSlotResult;
  location: OnlineDeliveryPhotoSlotResult;
  needsGasUpdate?: boolean;
  error?: string;
  resolvedAt: string;
}

export type HiredTransferSlipCategory =
  | 'cash_online'
  | 'cash_sales'
  | 'paper_fee'
  | 'other';

export interface HiredTransferSlip {
  id: string;
  workDate: string; // YYYY-MM-DD (วันที่วิ่งงาน)
  category?: HiredTransferSlipCategory; // หมวดหมู่แยกแทปจัดเก็บ (รถเงินสดออนไลน์ / รถเงินสดงานเซลล์ / ค่ากระดาษ / อื่นๆ)
  driverName: string; // ชื่อผู้รับงาน (optional, may be empty)
  note: string; // หมายเหตุเพิ่มเติม (optional, may be empty)
  fileId: string; // Google Drive fileId
  imageUrl: string; // Direct display URL for Drive image
  webViewLink: string; // Google Drive view link
  uploadedAt: string; // ISO timestamp
  uploadedBy: string; // Staff name
  warehouseId?: string;
  localPreviewUrl?: string; // Ephemeral in-memory dataUrl for instant rendering / PDF
}

export type OnlineCustomerCaseTabType = 'daily' | 'pending_fix' | 'complaint';

export type OnlineCustomerCasePlatform =
  | 'Shopee'
  | 'Lazada'
  | 'Tiktok'
  | 'LineOA'
  | 'Thaimart';

export type OnlineCustomerCaseStatus =
  | 'กำลังแก้ไข'
  | 'แก้ไขสำเร็จ'
  | 'หลุดส่ง'
  | 'ขนส่งไม่โทร'
  | 'ลูกค้าไม่พอใจ';

export interface OnlineCustomerCase {
  id: string;
  caseNumber: string; // รันอัตโนมัติ CASEYYYYMM#### เช่น CASE2026120001
  tabType: OnlineCustomerCaseTabType; // 'daily' = ปัญหารายวัน, 'pending_fix' = ปัญหาที่ต้องแก้, 'complaint' = เรื่องร้องเรียน
  caseDate: string; // YYYY-MM-DD (date only)
  platform: OnlineCustomerCasePlatform;
  orderNumber: string;
  note: string;
  status: OnlineCustomerCaseStatus | ''; // ว่างในแท็บ 1, 1 ใน 5 สถานะในแท็บ 2 และแท็บ 3
  imageUrls?: string[]; // รูปภาพแนบ Google Drive สูงสุด 3 รูป
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  warehouseId?: string;
}

export type OnlineDeliveryPodStatus = 'completed' | 'deferred' | 'cancelled';

export interface OnlineDeliveryPodRecord {
  id: string;
  planDate: string; // YYYY-MM-DD
  orderNumber: string;
  orderGroupKey?: string;
  platform: string;
  recipientName: string;
  phone: string;
  address: string;
  district: string;
  postalCode: string;
  skuSummary: string;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  totalPacks: number;
  itemsSummary: string;
  customerNote: string;
  needsTaxInvoice: boolean;
  driverId: string;
  driverUsername: string;
  driverName: string;
  driverPhone: string;
  vehiclePlate: string;
  assignedRoute: string;
  status: OnlineDeliveryPodStatus;
  statusLabel: string; // 'จัดส่งสำเร็จ' | 'เลื่อนส่ง' | 'ยกเลิก'
  driverNote: string;
  photoProductUrl: string;
  photoReceiptUrl: string;
  photoLocationUrl: string;
  latitude?: number;
  longitude?: number;
  locationText: string; // "lat, lng"
  deliveredAt: string; // ISO string
  deliveredDateDisplay: string; // DD/MM/YYYY
  deliveredTimeDisplay: string; // HH:mm:ss
  syncedCompletedJobs: boolean;
  updatedAt: string;
  sheetsRowIndex?: number;
  paymentCollectionStatus?: 'collected' | 'unpaid' | 'not_applicable';
  paymentCollectedMethod?: 'cash' | 'transfer';
  paymentCollectedAmount?: number;
  paymentExpectedAmount?: number;
  paymentProofPhotoUrl?: string;
  paymentUnpaidReason?: string;
  warehouseId?: string;
}

export interface DailyStockCountRecord {
  id: string; // `${countDate}::${productId || sku}`
  countDate: string; // YYYY-MM-DD (1 round per day)
  productId: string;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  systemStock: number;
  countedQty: number;
  diffQty: number;
  breakdownText: string; // e.g. "3 พาเลท × 40 + 15 เศษ"
  note: string;
  countedBy: string;
  countedAt: string; // ISO timestamp
  warehouseId?: string;
  sheetsRowIndex?: number;
}

export interface WarehouseSaleItem {
  id: string;
  productId?: string;
  sku?: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  unit: string;
}

export interface WarehouseSaleRecord {
  id: string;
  billNumber: string; // e.g. WH-20261209-001
  saleDate: string; // YYYY-MM-DD
  soldAt: string; // ISO timestamp
  customerName: string;
  customerPhone?: string;
  items: WarehouseSaleItem[];
  totalQty: number;
  subtotal: number;
  discount: number;
  netAmount: number;
  paymentMethod: string;
  slipPhotoUrl?: string;
  note?: string;
  recordedBy: string;
  recordedById?: string;
  updatedAt: string;
  warehouseId?: string;
  sheetsRowIndex?: number;
}

export type DriverDeliveryRowJobType = 'online' | 'sales_preorder';

export interface DriverDailyDeliveryRow {
  rowNo: number; // 1..7
  startMileage: string;
  endMileage: string;
  docNo: string;
  customerRoute: string;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  jobType?: DriverDeliveryRowJobType; // ประเภทงาน: ออนไลน์ | เซลล์ Pre-Order
  startMileagePhoto?: string;
  endMileagePhoto?: string;
  startRecordedAt?: string;
  endRecordedAt?: string;
  expenseSubmittedAt?: string;
}

export interface DriverDailyExpenseLogRecord {
  logId: string; // e.g. DDL-2026-12-09-username
  logDate: string; // YYYY-MM-DD
  vehiclePlate: string;
  driverName: string;
  driverUsername: string;
  helperName: string;
  assignedRoutesSummary: string;
  startMileage: string;
  endMileage: string;
  totalDistanceKm: number;
  total350ml: number;
  total600ml: number;
  total1500ml: number;
  cashAdvance: number; // เบิกเงินไป
  fuelCost: number; // เติมน้ำมัน
  fuelMileage: string; // เลขไมล์เติม
  tollFee: number; // ค่าทางด่วน
  parkingFee: number; // ค่าที่จอดรถ
  allowanceFee: number; // เบี้ยเลี้ยง
  extraAdvance: number; // เบิกเพิ่ม
  otherExpense: number; // อื่นๆ
  totalExpenseAmount: number; // fuelCost + tollFee + parkingFee + allowanceFee + otherExpense
  deliveryRows: DriverDailyDeliveryRow[];
  startMileagePhoto?: string;
  endMileagePhoto?: string;
  startMileageRecordedAt?: string;
  endMileageRecordedAt?: string;
  expenseSubmittedAt?: string;
  updatedAt: string;
  updatedBy: string;
  warehouseId?: string;
  sheetsRowIndex?: number;
}

export interface WaterPaperPurchaseRecord {
  id: string;
  purchaseDate: string; // YYYY-MM-DD
  vehicleId?: string;
  plateNumber?: string;
  sellerName: string; // ชื่อผู้ขายกระดาษ (จากฐานข้อมูลรถ)
  bankName: string; // บัญชีธนาคาร (จากฐานข้อมูลรถ)
  bankAccountNumber: string; // เลขที่บัญชี (จากฐานข้อมูลรถ)
  sheetCount: number; // จำนวนแผ่น
  pricePerSheet: number; // ราคา / แผ่น (ค่าเริ่มต้น 3 บาท)
  totalAmount: number; // ยอดที่ต้องจ่าย (sheetCount * pricePerSheet)
  note?: string;
  recordedBy: string;
  recordedById?: string;
  createdAt: string;
  updatedAt: string;
  warehouseId?: string;
  sheetsRowIndex?: number;
}

export type AuditLogModule =
  | 'auth'
  | 'sales'
  | 'logistics'
  | 'online'
  | 'driver'
  | 'store'
  | 'system';

export type AuditLogAction =
  | 'LOGIN'
  | 'LOGOUT'
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'STATUS_CHANGE'
  | 'TRANSFER'
  | 'PRINT'
  | 'EXPORT'
  | 'SETTING';

export interface AuditLogFieldChange {
  before: unknown;
  after: unknown;
}

export interface AuditLogEntry {
  logId: string;
  timestamp: string; // ISO timestamp
  monthKey: string; // YYYY_MM (maps to sheet tab AuditLog_YYYY_MM)
  actorId: string;
  actorName: string;
  actorRole: string;
  module: AuditLogModule;
  action: AuditLogAction;
  entityType: string;
  entityId: string;
  entityLabel: string;
  summary: string;
  changes?: Record<string, AuditLogFieldChange>;
  status: 'success' | 'failed';
  source?: string;
  device: 'Mobile' | 'Desktop';
}

// ============================================================================
// Company Vehicle Trip Fees (ค่าเที่ยวรถบริษัท)
// ============================================================================

export type CompanyTripPersonRole = 'driver' | 'helper';
export type CompanyTripJobFilter = 'all' | 'online' | 'sales';

export interface CompanyTripClosing100Tier {
  id: string;
  minPacks: number;
  bonus: number;
  note?: string;
}

export interface PreOrderTripAllowanceTierConfig {
  trip1: number; // เบี้ยเลี้ยงเที่ยวที่ 1 (บาท) เช่น 50
  trip2: number; // เบี้ยเลี้ยงเที่ยวที่ 2 (บาท) เช่น 50
  trip3: number; // เบี้ยเลี้ยงเที่ยวที่ 3 (บาท) เช่น 100
  trip4Plus: number; // เบี้ยเลี้ยงเที่ยวที่ 4 ขึ้นไป (บาท/เที่ยว) เช่น 150
}

export interface CompanyTripFeeConfig {
  driverDailyWage: number; // ค่าแรงคนขับ (บาท/วัน) เช่น 420
  helperDailyWage: number; // ค่าแรงเด็กรถ (บาท/วัน) เช่น 372
  vehicleDailyCost: number; // ต้นทุนรถ (บาท/วัน) เช่น 372
  fuelConsumptionKmPerLiter: number; // อัตราสิ้นเปลือง (กม./ลิตร) เช่น 9.00
  fallbackFuelPrice: number; // ราคาน้ำมันสำรองกรณีวันในอดีตยังไม่มีราคาบันทึก เช่น 36.69
  // เกณฑ์ Incentive แยกกรณีไม่มีเด็กรถ / มีเด็กรถ / ฝั่งเด็กรถ (งานออนไลน์)
  soloMinPacksForIncentive: number; // ขั้นต่ำยอดส่งเมื่อวิ่งคนเดียว เช่น 250
  soloDriverMultiplier: number; // ตัวคูณเมื่อวิ่งคนเดียว เช่น 0.60
  withHelperMinPacksForIncentive: number; // ขั้นต่ำยอดส่งเมื่อมีเด็กรถ เช่น 250
  withHelperDriverMultiplier: number; // ตัวคูณคนขับเมื่อมีเด็กรถ เช่น 0.30
  helperMinPacksForIncentive: number; // ขั้นต่ำยอดส่งฝั่งเด็กรถ เช่น 250
  helperMultiplier: number; // ตัวคูณฝั่งเด็กรถ เช่น 0.30
  // เกณฑ์ค่าปิด 100% (งานออนไลน์)
  minPacksForClosing100: number; // ยอดส่งขั้นต่ำเพื่อรับค่าปิด 100% เช่น 1 หรือ 200
  closing100Tiers: CompanyTripClosing100Tier[];
  // เกณฑ์เบี้ยเลี้ยงงานเซลล์ Pre-Order (บวกสะสมตามจำนวนเที่ยว แยกคนขับ/เด็กรถ)
  preOrderDriverAllowance: PreOrderTripAllowanceTierConfig;
  preOrderHelperAllowance: PreOrderTripAllowanceTierConfig;
  // เกณฑ์สวัสดิการเพิ่มเติมวิคที่ 2 (วันที่ 11-25)
  phoneAllowance: number; // ค่าโทรศัพท์ ประจำวิคที่ 2 (บาท)
  diligenceBonus: number; // เบี้ยขยัน ประจำวิคที่ 2 กรณีไม่มีวันลาหรือหยุดงาน (บาท)
  updatedAt?: string;
  updatedBy?: string;
}

export interface DailyFuelPriceRecord {
  priceDate: string; // YYYY-MM-DD
  fuelType: string; // e.g. 'ดีเซล (ปตท.)'
  pricePerLiter: number; // บาท/ลิตร
  source: string; // e.g. 'ปตท. (PTT Retail Oil Price)' | 'แก้ไขด้วยตนเอง'
  isManualOverride: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface CompanyTripDayOverride {
  overrideId: string; // `${tripDate}__${personRole}__${normalizedPersonName}`
  tripDate: string; // YYYY-MM-DD
  personName: string;
  personRole: CompanyTripPersonRole;
  isDayOff: boolean; // ไฮไลท์สีดำทั้งแถว
  dayOffReason?: string; // เช่น ลาป่วย, หยุดประจำสัปดาห์
  note?: string; // หมายเหตุช่องคอลัมน์ 7
  manualRounds?: number | null;
  manualVehiclePlate?: string | null;
  manualLocation?: string | null;
  manualStopCount?: number | null;
  manualStartMileage?: number | null;
  manualEndMileage?: number | null;
  manualTollFee?: number | null;
  manualParkingFee?: number | null;
  manualAllowanceFee?: number | null;
  manualPreOrderTrips?: number | null; // จำนวนเที่ยวงานเซลล์ Pre-Order (แก้ทับการนับอัตโนมัติ)
  manualAcceptedPacks?: number | null;
  manualDeliveredPacks?: number | null;
  hasHelperOverride?: boolean | null; // null = ใช้ตามบันทึกจริง, true/false = บังคับมี/ไม่มีเด็กรถ
  helperNameOverride?: string | null;
  updatedAt?: string;
  updatedBy?: string;
}

export interface CompanyTripCalculatedRow {
  rowKey: string;
  rowIndex: number; // 1. ลำดับ
  tripDate: string; // 2. วันที่ (YYYY-MM-DD)
  travelerName: string; // 3. ผู้เดินทาง
  travelerRole: CompanyTripPersonRole;
  rounds: number; // 4. รอบ
  vehiclePlate: string; // 5. ทะเบียนรถ
  location: string; // 6. สถานที่
  note: string; // 7. หมายเหตุ
  isDayOff: boolean; // ไฮไลท์สีดำทั้งแถว
  dayOffReason: string;
  stopCount: number; // 8. จำนวนจุด
  startMileage: number | null; // 9. ไมล์ไป
  endMileage: number | null; // 10. ไมล์กลับ
  distanceKm: number; // 11. ระยะทาง
  fuelPriceUsed: number; // ราคาน้ำมันที่ใช้คำนวณของวันนั้น
  fuelPriceIsFallback: boolean;
  fuelCost: number; // 12. ค่าน้ำมัน
  tollFee: number; // 13. ค่าทางด่วน
  parkingFee: number; // 14. ค่าจอดรถ
  driverWage: number; // 15. ค่าแรง คนขับ
  helperWage: number; // 16. ค่าแรง เด็กรถ
  vehicleCost: number; // 17. ต้นทุนรถ
  subtotalVehicleCost: number; // 18. รวม (12..17)
  acceptedPacks: number; // 19. ยอดรับ
  deliveredPacks: number; // 20. ยอดส่ง
  deliveryPercent: number; // 21. % จัดส่ง (0..100)
  multiplier: number | null; // 22. ตัวคูณ
  allowanceFee: number; // 23. เบี้ยเลี้ยง
  preOrderTrips: number; // จำนวนเที่ยวงานเซลล์ Pre-Order ที่นับได้ (หรือแก้ทับ)
  preOrderAllowanceFee: number; // เบี้ยเลี้ยงที่คำนวณได้จากเกณฑ์งานเซลล์ Pre-Order
  incentiveAmount: number; // 24. Incentive
  closing100Bonus: number; // 25. ปิด 100%
  subtotalReward: number; // 26. รวม (23..25)
  grandTotalExpense: number; // 27. รวมค่าใช้จ่าย (18 + 26)
  avgCostPerPack: number; // 28. เฉลี่ย/แพค (27 / 20)
  hasHelper: boolean;
  helperName: string;
  driverName: string;
  jobCategories: Array<'online' | 'sales'>;
  hasOverride: boolean;
  override?: CompanyTripDayOverride;
}

// ============================================================================
// PARTNER TRIP FEES (เมนู ค่าเที่ยวรถร่วม)
// ============================================================================

export type PartnerTripPeriodMode = 'first_half' | 'second_half' | 'full_month';

export interface PartnerTripPackRateTier {
  id: string;
  packThreshold: number; // เช่น 450, 500, 550
  feeAmount: number; // เช่น 675, 760, 850
  label?: string;
}

export interface PartnerTripIncentiveStep {
  stepNumber: number; // 1, 2, 3, 4
  minMonthlyTrips: number; // 52, 78, 91, 104
  bonusAmount: number; // 1000
  requireZeroAbsence: boolean; // Step 1 = true (เบี้ยขยันไม่ขาดไม่ลา)
  description: string;
}

export interface PartnerTripFeeConfig {
  packRateTiers: PartnerTripPackRateTier[];
  dishSoapRatePerCarton: number; // ค่าเที่ยวน้ำยาล้างจาน ลังละ 8 บาท
  fuelConsumptionKmPerLiter: number; // อัตราสิ้นเปลือง 10 กม./ลิตร
  miscCostPerKm: number; // ค่าใช้จ่ายเบ็ดเตล็ด 1 บาท/กม.
  fallbackFuelPrice: number; // ราคาน้ำมันสำรองกรณีวันนั้นยังไม่มีราคาบันทึก
  weight350mlKg: number; // 4.2 กก./แพ็ค
  weight600mlKg: number; // 7.2 กก./แพ็ค (รวมแถม 600ml)
  weight1500mlKg: number; // 9.0 กก./แพ็ค
  weightDishSoapKg: number; // 0 กก./ลัง (ค่าเริ่มต้นตามแบบฟอร์ม)
  incentiveSteps: PartnerTripIncentiveStep[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface CustomerLogisticsMeta {
  customerId?: string;
  customerName: string;
  customerCode?: string;
  locationArea?: string;
  oneWayDistanceKm?: number | null;
  updatedAt?: string;
}

export interface PartnerTripEntryOverride {
  entryId: string;
  sourceType: 'order' | 'manual';
  driverKey: string;
  driverName: string;
  vehiclePlate: string;
  tripDate: string; // YYYY-MM-DD
  customerCode?: string;
  customerName?: string;
  billNumber?: string;
  locationArea?: string;
  qty350ml?: number | null;
  qty600ml?: number | null;
  qty1500ml?: number | null;
  freebie600ml?: number | null;
  dishSoapCartons?: number | null;
  oneWayDistanceKm?: number | null;
  roundTripDistanceKm?: number | null;
  waterTripFeeOverride?: number | null;
  dishSoapFeeOverride?: number | null;
  specialAmount?: number | null;
  isDayOff?: boolean; // ตั้งเป็นวันหยุด / ลางาน (ไฮไลท์แถวสีดำทั้งแถว)
  dayOffReason?: string; // เหตุผลการหยุด เช่น ลาป่วย, ลากิจ, วันหยุดประจำสัปดาห์
  note?: string;
  isDeleted?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PartnerTripMonthlyMeta {
  metaKey: string; // `${yearMonth}__${driverKey}`
  yearMonth: string; // YYYY-MM
  driverKey: string;
  driverName: string;
  absenceDays: number; // จำนวนการลางาน/ขาดงาน/วันหยุด
  note?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PartnerTripCalculatedRow {
  entryId: string;
  sourceType: 'order' | 'manual';
  rowIndex: number; // ลำดับ (รันต่อเนื่องตลอดทั้งเดือน 1..N)
  tripDate: string; // YYYY-MM-DD
  customerId?: string;
  customerCode: string;
  customerName: string;
  billNumber: string;
  locationArea: string;
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  freebie600ml: number;
  totalWaterPacks: number; // รวมแพ็คน้ำดื่ม (350+600+1500+แถม600)
  dishSoapCartons: number; // น้ำยาล้างจาน โมโม่ 545 g. (ลัง)
  fuelPriceUsed: number;
  fuelPriceIsFallback: boolean;
  vehiclePlate: string;
  driverName: string;
  driverKey: string;
  weightKg: number;
  oneWayDistanceKm: number | null;
  roundTripDistanceKm: number; // ระยะทางไป-กลับ (กม.)
  distanceMissing: boolean;
  waterTripFee: number; // ค่าเที่ยว (น้ำดื่ม)
  waterTripFeeIsOverridden: boolean;
  dishSoapTripFee: number; // ค่าเที่ยว (น้ำยาล้างจาน)
  dishSoapTripFeeIsOverridden: boolean;
  specialAmount: number; // พิเศษ
  fuelCost: number; // ค่าน้ำมัน
  miscCost: number; // ค่าใช้จ่ายเบ็ดเตล็ด
  rowTotalCost: number; // ยอดรวมค่าขนส่งของแถวนี้
  avgCostPerPack: number; // ค่าขนส่งเฉลี่ย (rowTotalCost / totalWaterPacks)
  isDayOff: boolean; // แถววันหยุด (ไฮไลท์สีดำทั้งแถว ไม่นับรวมในจำนวนเที่ยว/ค่าเฉลี่ย)
  dayOffReason: string;
  hasOverride: boolean;
  override?: PartnerTripEntryOverride;
  orderRef?: Order;
}

export interface PartnerTripIncentiveResult {
  stepNumber: number;
  minMonthlyTrips: number;
  bonusAmount: number;
  requireZeroAbsence: boolean;
  description: string;
  qualified: boolean;
  earnedAmount: number;
}

export interface PartnerTripColumnTotals {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  freebie600ml: number;
  totalWaterPacks: number;
  dishSoapCartons: number;
  fuelPriceSum: number;
  weightKg: number;
  roundTripDistanceKm: number;
  waterTripFee: number;
  dishSoapTripFee: number;
  specialAmount: number;
  fuelCost: number;
  miscCost: number;
  totalPriceBeforeIncentive: number;
}

export interface PartnerTripColumnAverages {
  qty350ml: number;
  qty600ml: number;
  qty1500ml: number;
  freebie600ml: number;
  totalWaterPacks: number;
  dishSoapCartons: number;
  fuelPriceAvg: number;
  weightKg: number;
  roundTripDistanceKm: number;
  waterTripFee: number;
  dishSoapTripFee: number;
  specialAmount: number;
  fuelCost: number;
  miscCost: number;
  avgCostPerPack: number;
}

export interface PartnerTripLedgerSummary {
  driverKey: string;
  driverName: string;
  vehiclePlate: string;
  yearMonth: string; // YYYY-MM
  periodMode: PartnerTripPeriodMode;
  periodStartIso: string;
  periodEndIso: string;
  periodCodeLabel: string; // เช่น "1-15/11/2026" หรือ "16-30/11/2026"
  fullMonthLabel: string; // เช่น "1-30.11.2026"
  rows: PartnerTripCalculatedRow[];
  totals: PartnerTripColumnTotals;
  averages: PartnerTripColumnAverages;
  // Incentive (คิดจากรอบสะสมทั้งเดือน 1-สิ้นเดือน, บวกยอดในงวดครึ่งหลังหรือดูทั้งเดือน)
  showIncentiveInPeriod: boolean;
  incentiveResults: PartnerTripIncentiveResult[];
  incentiveTotalEarned: number;
  incentiveAppliedToPeriod: number;
  grandTotalWithIncentive: number;
  grandAvgCostPerPack: number;
  // สรุปวันหยุด (ไฮไลท์สีดำ)
  periodActiveTripCount: number;
  periodDayOffCount: number;
  monthlyDayOffCount: number;
  dayOffNotes: Array<{ date: string; reason: string }>;
  periodDayOffNotes: Array<{ date: string; reason: string }>;
  // ข้อมูลการทำงานสะสมทั้งเดือน (1-สิ้นเดือน) สำหรับกล่องสรุปท้ายเอกสาร
  monthlyAbsenceDays: number;
  monthlyTripCount: number;
  monthlyTotalPacks: number;
  monthlyTotalTripFeesWithIncentive: number;
}

// ============================================================================
// Warehouse Inbound / Outbound & Stock Card Management
// ============================================================================

export type WarehouseMovementDirection = 'inbound' | 'outbound';

export type WarehouseInboundType =
  | 'factory_in'
  | 'customer_return'
  | 'transfer_in'
  | 'adjust_in';

export type WarehouseOutboundType =
  | 'truck_dispatch'
  | 'sales_order_out'
  | 'counter_sale_out'
  | 'transfer_out'
  | 'damaged_sample'
  | 'adjust_out';

export type WarehouseMovementType = WarehouseInboundType | WarehouseOutboundType;

export type WarehouseMovementSourceType =
  | 'manual'
  | 'delivery_plan'
  | 'sales_order'
  | 'counter_sale'
  | 'stock_transfer'
  | 'daily_stock_adjust'
  | 'cashvan_load'
  | 'cashvan_return';

export type WarehouseMovementStatus = 'posted' | 'voided';

export interface WarehouseStockMovementItem {
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  pallets: number;
  perPallet: number;
  looseQty: number;
  totalQty: number;
  lotNumber?: string;
  mfgDate?: string; // YYYY-MM-DD (optional)
  expDate?: string; // YYYY-MM-DD (optional)
  note?: string;
}

export interface WarehouseStockMovement {
  id: string;
  documentNumber: string; // IN-YYYYMMDD-001 or OUT-YYYYMMDD-001
  direction: WarehouseMovementDirection;
  movementType: WarehouseMovementType;
  status: WarehouseMovementStatus;
  movementDate: string; // YYYY-MM-DD
  warehouseId: string;
  counterpartyName?: string; // โรงงาน / ลูกค้า / สายรถ / คลังคู่ค้า
  vehiclePlate?: string;
  driverName?: string;
  referenceCode?: string; // เลขใบส่งของโรงงาน / เลขออเดอร์ / เลขใบโอน
  sourceType: WarehouseMovementSourceType;
  sourceRefKey?: string; // Idempotency key preventing duplicate posting from Sync Queue
  items: WarehouseStockMovementItem[];
  totalQty: number;
  photoUrls?: string[];
  note?: string;
  createdBy: string;
  createdById?: string;
  createdAt: string;
  updatedAt?: string;
  voidedBy?: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface WarehouseMinStockRule {
  id: string; // `${warehouseId}::${productKey}`
  warehouseId: string;
  productKey: string;
  productName: string;
  minQty: number;
  reorderTargetQty?: number;
  updatedBy: string;
  updatedAt: string;
}

export interface WarehousePendingSyncItem {
  id: string;
  sourceType: Exclude<WarehouseMovementSourceType, 'manual' | 'daily_stock_adjust'>;
  sourceRefKey: string;
  direction: WarehouseMovementDirection;
  suggestedMovementType: WarehouseMovementType;
  date: string; // YYYY-MM-DD
  warehouseId: string;
  title: string;
  subtitle: string;
  counterpartyName: string;
  vehiclePlate?: string;
  driverName?: string;
  referenceCode: string;
  items: WarehouseStockMovementItem[];
  totalQty: number;
  sourceCount: number;
}

export interface WarehouseStockBalanceRow {
  productKey: string;
  productId?: string;
  sku?: string;
  productName: string;
  category?: string;
  unit: string;
  warehouseId: string;
  inboundQty: number;
  outboundQty: number;
  systemBalance: number;
  latestDailyCountQty: number | null;
  latestDailyCountDate: string | null;
  varianceVsDailyCount: number | null; // latestDailyCountQty - systemBalance
  minStockQty: number | null;
  reorderTargetQty: number | null;
  isBelowMinStock: boolean;
  shortageToMin: number;
  lastMovementAt: string | null;
  activeLots: string[];
}

export interface WarehouseStockCardEntry {
  entryId: string;
  movementId: string;
  documentNumber: string;
  movementDate: string;
  createdAt: string;
  warehouseId: string;
  direction: WarehouseMovementDirection;
  movementType: WarehouseMovementType;
  counterpartyName?: string;
  vehiclePlate?: string;
  referenceCode?: string;
  productName: string;
  unit: string;
  pallets: number;
  perPallet: number;
  looseQty: number;
  inQty: number;
  outQty: number;
  runningBalance: number;
  lotNumber?: string;
  mfgDate?: string;
  expDate?: string;
  note?: string;
  createdBy: string;
}

// ============================================================================
// Cashvan (หน่วยรถขายเงินสด) Domain Models
// ============================================================================

export type CashvanTripStatus =
  | 'draft'
  | 'pending_load'
  | 'active'
  | 'pending_return'
  | 'pending_settlement'
  | 'closed';

export type CashvanLoadStatus = 'pending' | 'approved' | 'rejected';

export type CashvanPromotionType =
  | 'bundle'
  | 'buy_x_get_y'
  | 'tiered_price'
  | 'bill_discount';

export type CashvanPaymentMethod = 'cash' | 'transfer';

export interface CashvanStockItem {
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  qty: number;
  unitPrice?: number;
}

export interface CashvanPromotionBundleComponent {
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  qty: number;
  regularUnitPrice: number;
}

export interface CashvanTierRule {
  minQty: number;
  unitPrice: number;
}

export interface CashvanPromotion {
  id: string;
  code: string;
  name: string;
  description?: string;
  type: CashvanPromotionType;
  isActive: boolean;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  warehouseIds: string[]; // [] = ทุกคลัง
  routeIds: string[]; // [] = ทุกสายรถ
  maxPerBill?: number; // จำกัดสิทธิ์ต่อบิล (0 หรือ undefined = ไม่จำกัด)
  // 1) bundle: จัดเซ็ตคละสินค้าในราคาเหมาพิเศษ
  bundleItems?: CashvanPromotionBundleComponent[];
  bundlePrice?: number;
  // 2) buy_x_get_y: ซื้อครบ X แถมฟรี Y
  buyProductId?: string;
  buyProductName?: string;
  buyUnit?: string;
  buyQty?: number;
  freeProductId?: string;
  freeProductName?: string;
  freeUnit?: string;
  freeQty?: number;
  // 3) tiered_price: ราคาขั้นบันไดตามจำนวนซื้อ
  tierProductId?: string;
  tierProductName?: string;
  tierUnit?: string;
  tiers?: CashvanTierRule[];
  // 4) bill_discount: ส่วนลดท้ายบิลเป็นบาทหรือเปอร์เซ็นต์
  minBillAmount?: number;
  discountMode?: 'amount' | 'percent';
  discountValue?: number;
  maxDiscountAmount?: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashvanLoadRequestItem {
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  requestedQty: number;
  approvedQty: number;
  unitPrice?: number;
  note?: string;
}

export interface CashvanLoadRequest {
  id: string;
  documentNumber: string; // CVL-YYYYMMDD-001
  tripId: string;
  warehouseId: string;
  vehiclePlate: string;
  driverName: string;
  requestType: 'initial' | 'topup';
  status: CashvanLoadStatus;
  items: CashvanLoadRequestItem[];
  totalRequestedQty: number;
  totalApprovedQty: number;
  note?: string;
  storeNote?: string;
  inventoryMovementId?: string;
  inventoryDocumentNumber?: string;
  requestedBy: string;
  requestedById?: string;
  requestedAt: string;
  approvedBy?: string;
  approvedById?: string;
  approvedAt?: string;
  rejectedReason?: string;
}

export interface CashvanSaleLineItem {
  id: string;
  lineType: 'product' | 'bundle' | 'freebie';
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  qty: number;
  regularUnitPrice: number;
  unitPrice: number;
  lineTotal: number;
  discountAmount: number;
  promotionId?: string;
  promotionName?: string;
  bundleComponents?: Array<{
    productId?: string;
    sku?: string;
    productName: string;
    unit: string;
    qtyPerBundle: number;
    totalQty: number;
  }>;
}

export interface CashvanAppliedPromotionSummary {
  promotionId: string;
  promotionName: string;
  promotionType: CashvanPromotionType;
  discountAmount: number;
  freebieSummary?: string;
  timesApplied: number;
}

export interface CashvanSaleRecord {
  id: string;
  receiptNumber: string; // CVB-YYYYMMDD-001
  tripId: string;
  warehouseId: string;
  saleDate: string; // YYYY-MM-DD
  createdAt: string;
  vehiclePlate: string;
  routeName?: string;
  salespersonId?: string;
  salespersonName: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  isWalkIn: boolean;
  items: CashvanSaleLineItem[];
  appliedPromotions: CashvanAppliedPromotionSummary[];
  subtotalBeforeDiscount: number;
  promoDiscountTotal: number;
  manualBillDiscount: number;
  manualBillDiscountMode?: 'amount' | 'percent';
  manualBillDiscountInput?: number;
  netTotal: number;
  paymentMethod: CashvanPaymentMethod;
  cashReceived?: number;
  cashChange?: number;
  transferSlipUrl?: string;
  transferRef?: string;
  note?: string;
  status: 'completed' | 'voided';
  voidedBy?: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface CashvanReturnLineItem {
  productKey: string;
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  openingCarryOverQty: number;
  approvedLoadQty: number;
  soldNormalQty: number;
  soldBundleQty: number;
  freebieQty: number;
  systemRemainingQty: number;
  goodReturnQty: number;
  damagedQty: number;
  damagedReason?: string;
  carryOverQty: number;
  varianceQty: number; // (goodReturn + damaged + carryOver) - systemRemaining
  storeVerifiedGoodQty?: number;
  storeVerifiedDamagedQty?: number;
}

export interface CashvanReturnRecord {
  id: string;
  documentNumber: string; // CVR-YYYYMMDD-001
  tripId: string;
  warehouseId: string;
  returnDate: string; // YYYY-MM-DD
  vehiclePlate: string;
  driverName: string;
  lines: CashvanReturnLineItem[];
  totalGoodReturnQty: number;
  totalDamagedQty: number;
  totalCarryOverQty: number;
  totalVarianceQty: number;
  damagedPhotoUrls?: string[];
  salesNote?: string;
  storeStatus: 'pending' | 'approved';
  storeNote?: string;
  storeApprovedBy?: string;
  storeApprovedAt?: string;
  inventoryMovementId?: string;
  inventoryDocumentNumber?: string;
  submittedBy: string;
  submittedAt: string;
}

export interface CashvanSettlementInfo {
  expectedCash: number;
  actualCashHanded: number;
  cashVariance: number;
  expectedTransfer: number;
  verifiedTransfer: number;
  transferSlipCount: number;
  tripExpenseNote?: string;
  tripExpenseAmount?: number;
  submittedBy?: string;
  submittedAt?: string;
  settlementStatus: 'pending' | 'approved';
  approvedBy?: string;
  approvedAt?: string;
  approverNote?: string;
}

export interface CashvanTripRecord {
  id: string;
  tripCode: string; // CV-YYYYMMDD-001
  tripDate: string; // YYYY-MM-DD
  warehouseId: string;
  vehicleId?: string;
  vehiclePlate: string;
  vehicleName?: string;
  routeId?: string;
  routeName?: string;
  salespersonId?: string;
  salespersonName: string;
  status: CashvanTripStatus;
  carryOverFromTripId?: string;
  carryOverItems: CashvanStockItem[];
  settlement?: CashvanSettlementInfo;
  note?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface CashvanVanStockRow {
  productKey: string;
  productId?: string;
  sku?: string;
  productName: string;
  unit: string;
  unitPrice: number;
  openingCarryOverQty: number;
  approvedLoadQty: number;
  pendingLoadQty: number;
  soldNormalQty: number;
  soldBundleQty: number;
  freebieQty: number;
  totalOutQty: number;
  systemRemainingQty: number;
}



