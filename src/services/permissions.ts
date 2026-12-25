import {
  DataScope,
  DataScopeKey,
  PermissionKey,
  RoleColorTone,
  RoleDefinition,
  SalesDivision,
  StaffRole,
  StaffUser,
  TeamGroup,
  UserPermissionOverrides,
} from '../types';

export interface PermissionActionDef {
  key: PermissionKey;
  label: string;
  shortLabel: string;
  tone?: 'neutral' | 'danger' | 'accent';
}

export interface PermissionRowDef {
  id: string;
  label: string;
  description: string;
  viewKey: PermissionKey;
  actions: PermissionActionDef[];
}

export interface PermissionModuleDef {
  id: 'sales' | 'cashvan' | 'logistics' | 'finance' | 'store' | 'online' | 'driver' | 'lounge' | 'system';
  title: string;
  description: string;
  rows: PermissionRowDef[];
}

export const PERMISSION_MODULES: PermissionModuleDef[] = [
  {
    id: 'sales',
    title: '1. เมนูงานขาย (Sales)',
    description: 'ภาพรวมยอดขาย รายการออเดอร์ ฐานลูกค้า เช็คอินร้านค้า และบันทึกค่าใช้จ่าย',
    rows: [
      {
        id: 'dashboard',
        label: 'ภาพรวมยอดขาย',
        description: 'เข้าดูแดชบอร์ดสรุปยอดขายและสถิติ',
        viewKey: 'dashboard:view',
        actions: [{ key: 'dashboard:view', label: 'เข้าดู', shortLabel: 'ดู' }],
      },
      {
        id: 'orders',
        label: 'รายการออเดอร์',
        description: 'ดู สร้าง แก้ไข อัปเดตสถานะ และลบออเดอร์',
        viewKey: 'orders:view',
        actions: [
          { key: 'orders:view', label: 'ดูรายการ', shortLabel: 'ดู' },
          { key: 'orders:create', label: 'ลงออเดอร์ใหม่', shortLabel: 'เพิ่ม' },
          { key: 'orders:edit', label: 'แก้ไขออเดอร์', shortLabel: 'แก้ไข' },
          { key: 'orders:update_status', label: 'เปลี่ยนสถานะ', shortLabel: 'อัปเดตสถานะ', tone: 'accent' },
          { key: 'orders:delete', label: 'ลบออเดอร์', shortLabel: 'ลบ', tone: 'danger' },
        ],
      },
      {
        id: 'customers',
        label: 'ข้อมูลลูกค้า',
        description: 'จัดการรายชื่อร้านค้า พิกัด และรูปภาพหน้าร้าน',
        viewKey: 'customers:view',
        actions: [
          { key: 'customers:view', label: 'ดูรายชื่อ', shortLabel: 'ดู' },
          { key: 'customers:create', label: 'เพิ่มลูกค้าใหม่', shortLabel: 'เพิ่ม' },
          { key: 'customers:edit', label: 'แก้ไขข้อมูล', shortLabel: 'แก้ไข' },
          { key: 'customers:delete', label: 'ลบลูกค้า', shortLabel: 'ลบ', tone: 'danger' },
        ],
      },
      {
        id: 'checkin',
        label: 'เช็คอินร้านค้า',
        description: 'บันทึกการเข้าเยี่ยมร้านค้าและดูประวัติเช็คอิน',
        viewKey: 'checkin:view',
        actions: [
          { key: 'checkin:view', label: 'ดูประวัติ', shortLabel: 'ดู' },
          { key: 'checkin:create', label: 'บันทึกเช็คอิน', shortLabel: 'เช็คอิน' },
          { key: 'checkin:edit', label: 'แก้ไขแผน/ประวัติ', shortLabel: 'แก้ไข' },
        ],
      },
      {
        id: 'expenses',
        label: 'บันทึกเลขไมล์ / ค่าใช้จ่าย',
        description: 'บันทึกเลขไมล์ไป-กลับ และบันทึกค่าใช้จ่ายรายวันของพนักงานขาย',
        viewKey: 'expenses:view',
        actions: [
          { key: 'expenses:view', label: 'ดูรายการ', shortLabel: 'ดู' },
          { key: 'expenses:create', label: 'บันทึกข้อมูล', shortLabel: 'เพิ่ม' },
          { key: 'expenses:edit', label: 'แก้ไขรายการ', shortLabel: 'แก้ไข' },
          { key: 'expenses:delete', label: 'ลบรายการ', shortLabel: 'ลบ', tone: 'danger' },
        ],
      },
    ],
  },
  {
    id: 'logistics',
    title: '2. เมนูโลจิสติกส์ (Logistics)',
    description: 'ภาพรวมการจัดส่ง แผนจัดส่งงานเซลล์ แผนจัดส่งออนไลน์ จัดการรถขนส่ง และบำรุงรักษารถ',
    rows: [
      {
        id: 'logistics_dashboard',
        label: 'ภาพรวมการจัดส่ง',
        description: 'ดูแดชบอร์ดสรุปงานจัดส่งและต้นทุนโลจิสติกส์',
        viewKey: 'logistics_dashboard:view',
        actions: [{ key: 'logistics_dashboard:view', label: 'เข้าดู', shortLabel: 'ดู' }],
      },
      {
        id: 'logistics',
        label: 'แผนจัดส่งงานเซลล์ / แผนจัดส่งออนไลน์',
        description: 'จัดสายรถ มอบหมายคนขับ เพิ่มหมายเหตุ พิมพ์ใบเบิกสินค้า และอัปเดตสถานะจัดส่ง',
        viewKey: 'logistics:view',
        actions: [
          { key: 'logistics:view', label: 'ดูแผนจัดส่ง', shortLabel: 'ดู' },
          { key: 'logistics:edit', label: 'จัดการ/อัปเดตแผน', shortLabel: 'แก้ไข' },
        ],
      },
      {
        id: 'fleet_vehicles',
        label: 'จัดการรถ',
        description: 'ข้อมูลทะเบียนรถ ประกัน ภาษี และ พ.ร.บ.',
        viewKey: 'fleet_vehicles:view',
        actions: [
          { key: 'fleet_vehicles:view', label: 'ดูรายการรถ', shortLabel: 'ดู' },
          { key: 'fleet_vehicles:edit', label: 'เพิ่ม/แก้ไขรถ', shortLabel: 'แก้ไข' },
          { key: 'fleet_vehicles:delete', label: 'ลบข้อมูลรถ', shortLabel: 'ลบ', tone: 'danger' },
        ],
      },
      {
        id: 'maintenance',
        label: 'บำรุงรักษารถ',
        description: 'ประวัติซ่อมบำรุง เปลี่ยนถ่ายน้ำมันเครื่อง และค่าใช้จ่ายซ่อม',
        viewKey: 'maintenance:view',
        actions: [
          { key: 'maintenance:view', label: 'ดูประวัติซ่อม', shortLabel: 'ดู' },
          { key: 'maintenance:edit', label: 'เพิ่ม/แก้ไขบันทึก', shortLabel: 'แก้ไข' },
        ],
      },
    ],
  },
  {
    id: 'finance',
    title: '3. เมนูการเงิน-ค่าใช้จ่าย (Finance & Expenses)',
    description: 'คิวเปิดบิล ค่าใช้จ่ายรถเงินสด ค่าเที่ยวรถร่วม/รถบริษัท สลิปโอนรถเงินสด และจัดการเงินประกัน',
    rows: [
      {
        id: 'sales_billing',
        label: 'ออเดอร์ที่ต้องเปิดบิล',
        description: 'ตรวจสอบคิวออเดอร์รอเปิดบิลรายวันและบันทึกเลขที่บิล',
        viewKey: 'sales_billing:view',
        actions: [
          { key: 'sales_billing:view', label: 'ดูรายการรอเปิดบิล', shortLabel: 'ดูคิวบิล' },
          {
            key: 'sales_billing:edit',
            label: 'บันทึกและแก้ไขเลขที่บิล',
            shortLabel: 'บันทึกเลขบิล',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'customer_receivables',
        label: 'ยอดค้างชำระลูกค้า',
        description: 'ติดตามยอดเก็บเงินและยอดค้างชำระจากออเดอร์เซลล์ Pre-Order & Motocycle พร้อมบันทึกรับชำระย้อนหลังทีละงวด',
        viewKey: 'customer_receivables:view',
        actions: [
          {
            key: 'customer_receivables:view',
            label: 'ดูรายการยอดค้างชำระและประวัติหลักฐานรับเงิน',
            shortLabel: 'ดูยอดค้าง',
          },
          {
            key: 'customer_receivables:collect',
            label: 'บันทึกรับชำระเงินย้อนหลังและยกเลิกรายการรับเงิน',
            shortLabel: 'รับชำระ/จัดการ',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'hired_vehicles',
        label: 'ค่าใช้จ่ายรถเงินสด',
        description: 'บันทึกและตรวจเที่ยววิ่งรถรับจ้างภายนอก',
        viewKey: 'hired_vehicles:view',
        actions: [
          { key: 'hired_vehicles:view', label: 'ดูรายการ', shortLabel: 'ดู' },
          { key: 'hired_vehicles:edit', label: 'เพิ่ม/แก้ไขเที่ยววิ่ง', shortLabel: 'แก้ไข' },
        ],
      },
      {
        id: 'partner_trip_fees',
        label: 'ค่าเที่ยวรถร่วม',
        description: 'ตรวจสอบและจัดการรายการค่าเที่ยวรถร่วมขนส่ง',
        viewKey: 'partner_trip_fees:view',
        actions: [
          { key: 'partner_trip_fees:view', label: 'ดูรายการค่าเที่ยวรถร่วม', shortLabel: 'ดู' },
          { key: 'partner_trip_fees:edit', label: 'เพิ่ม/แก้ไขค่าเที่ยวรถร่วม', shortLabel: 'แก้ไข' },
        ],
      },
      {
        id: 'company_trip_fees',
        label: 'ค่าเที่ยวรถบริษัท',
        description: 'ตรวจสอบและจัดการรายการค่าเที่ยวรถบริษัท',
        viewKey: 'company_trip_fees:view',
        actions: [
          { key: 'company_trip_fees:view', label: 'ดูรายการค่าเที่ยวรถบริษัท', shortLabel: 'ดู' },
          { key: 'company_trip_fees:edit', label: 'เพิ่ม/แก้ไขค่าเที่ยวรถบริษัท', shortLabel: 'แก้ไข' },
        ],
      },
      {
        id: 'hired_transfer_slips',
        label: 'สลิปโอนรถเงินสด',
        description: 'ดู พิมพ์สลิปโอน (4 ใบ/หน้า) อัปโหลด แก้ไข และลบหลักฐานสลิปโอนรถเงินสด',
        viewKey: 'hired_transfer_slips:view',
        actions: [
          { key: 'hired_transfer_slips:view', label: 'ดูและพิมพ์สลิปโอน', shortLabel: 'ดู' },
          {
            key: 'hired_transfer_slips:edit',
            label: 'อัปโหลด/แก้ไขสลิปโอน',
            shortLabel: 'อัปโหลด/แก้ไข',
            tone: 'accent',
          },
          {
            key: 'hired_transfer_slips:delete',
            label: 'ลบสลิปโอนรถเงินสด',
            shortLabel: 'ลบ',
            tone: 'danger',
          },
        ],
      },
      {
        id: 'deposits',
        label: 'จัดการเงินประกัน',
        description: 'บันทึกมัดจำถัง เงินประกันรถร่วม และประวัติหัก/เบิก',
        viewKey: 'deposits:view',
        actions: [
          { key: 'deposits:view', label: 'ดูรายการ', shortLabel: 'ดู' },
          { key: 'deposits:edit', label: 'เพิ่ม/แก้ไข/คืนเงิน', shortLabel: 'แก้ไข' },
        ],
      },
    ],
  },
  {
    id: 'store',
    title: '4. เมนูสโตร์ (Store)',
    description: 'ตรวจนับสต๊อคประจำวัน ขายหน้าโกดัง และรับซื้อกระดาษรองน้ำ',
    rows: [
      {
        id: 'store_inventory',
        label: 'รับเข้า–จ่ายออก & สต๊อค (Inbound / Outbound)',
        description: 'บันทึกรับสินค้าเข้า-จ่ายออก ยืนยันตัดสต๊อคจากคิวงาน ดูสต๊อคคงเหลือ Stock Card แจ้งเตือนสต๊อคต่ำ พิมพ์ใบรับ/ใบเบิก และส่งออก Excel',
        viewKey: 'store_inventory:view',
        actions: [
          { key: 'store_inventory:view', label: 'ดูสต๊อคคงเหลือ, Stock Card และส่งออก Excel', shortLabel: 'ดู/ส่งออก' },
          {
            key: 'store_inventory:inbound',
            label: 'บันทึกรับสินค้าเข้าคลังและยืนยันคิวรับเข้า',
            shortLabel: 'รับเข้า (IN)',
            tone: 'accent',
          },
          {
            key: 'store_inventory:outbound',
            label: 'บันทึกจ่ายสินค้าออกคลังและยืนยันคิวตัดสต๊อค',
            shortLabel: 'จ่ายออก (OUT)',
            tone: 'accent',
          },
          {
            key: 'store_inventory:manage',
            label: 'ปรับยอด ยกเลิกเอกสาร และตั้งค่าเกณฑ์ Min Stock',
            shortLabel: 'ปรับยอด/ตั้งค่า',
            tone: 'danger',
          },
        ],
      },
      {
        id: 'store_daily_stock',
        label: 'นับสต๊อครายวัน',
        description: 'ตรวจนับสต๊อครายวัน ใช้เครื่องคิดเลขพาเลท บันทึกประวัติรายวัน และส่งออก CSV',
        viewKey: 'store_daily_stock:view',
        actions: [
          { key: 'store_daily_stock:view', label: 'ดูรายการและประวัติการนับสต๊อค', shortLabel: 'ดู/ประวัติ' },
          {
            key: 'store_daily_stock:edit',
            label: 'บันทึกและแก้ไขการนับสต๊อครายวัน',
            shortLabel: 'นับ/บันทึก',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'store_warehouse_sales',
        label: 'ขายหน้าโกดัง',
        description: 'บันทึกขายหน้าร้าน สแกนบาร์โค้ด แนบสลิปการชำระเงิน และพิมพ์รายงานสรุปยอดขายประจำวัน',
        viewKey: 'store_warehouse_sales:view',
        actions: [
          { key: 'store_warehouse_sales:view', label: 'ดูรายการและสรุปยอดขายหน้าโกดัง', shortLabel: 'ดู/สรุปยอด' },
          {
            key: 'store_warehouse_sales:edit',
            label: 'บันทึก แก้ไข และลบรายการขายหน้าโกดัง',
            shortLabel: 'ขาย/บันทึก',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'store_paper_purchase',
        label: 'รับซื้อกระดาษรองน้ำ',
        description: 'บันทึกรับซื้อกระดาษรองน้ำ ดึงบัญชีธนาคารจากฐานข้อมูลรถ ตั้งค่าราคา/แผ่น และพิมพ์เอกสาร A4 แนวนอน',
        viewKey: 'store_paper_purchase:view',
        actions: [
          { key: 'store_paper_purchase:view', label: 'ดูรายการและพิมพ์เอกสารรับซื้อกระดาษรองน้ำ', shortLabel: 'ดู/พิมพ์' },
          {
            key: 'store_paper_purchase:edit',
            label: 'บันทึก แก้ไข ลบรายการ และตั้งค่าราคา/แผ่น',
            shortLabel: 'บันทึก/ตั้งค่า',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'store_transfers',
        label: 'โอนย้ายสินค้าระหว่างคลัง',
        description: 'สร้างใบส่งโอนสินค้าจากคลังต้นทาง พิมพ์ใบโอน และตรวจรับสินค้าเข้าคลังปลายทางแบบ 2 ขั้นตอน',
        viewKey: 'store_transfers:view',
        actions: [
          { key: 'store_transfers:view', label: 'ดูรายการและประวัติโอนย้ายสินค้า', shortLabel: 'ดู/พิมพ์' },
          {
            key: 'store_transfers:create',
            label: 'สร้างใบส่งโอนจากคลังต้นทาง',
            shortLabel: 'ส่งโอนออก',
            tone: 'accent',
          },
          {
            key: 'store_transfers:receive',
            label: 'ตรวจรับสินค้าเข้าคลังปลายทาง',
            shortLabel: 'ตรวจรับเข้า',
            tone: 'accent',
          },
        ],
      },
    ],
  },
  {
    id: 'online',
    title: '5. เมนูแอดมินออนไลน์ (Online Admin)',
    description: 'ข้อมูลการจัดส่งออนไลน์ (Shopee / Lazada / TikTok) และบันทึกเคสลูกค้า',
    rows: [
      {
        id: 'online_delivery',
        label: 'ข้อมูลการจัดส่ง',
        description: 'ดูรายการจัดส่งออนไลน์ รูปหลักฐาน และกดยืนยันการตรวจสอบ',
        viewKey: 'online_delivery:view',
        actions: [
          { key: 'online_delivery:view', label: 'ดูรายการและรูปหลักฐาน', shortLabel: 'ดู' },
          {
            key: 'online_delivery:check',
            label: 'กดเปลี่ยนเป็น "เช็คแล้ว"',
            shortLabel: 'กด "เช็คแล้ว"',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'online_customer_cases',
        label: 'บันทึกเคสลูกค้า',
        description: 'บันทึกปัญหารายวัน ติดตามปัญหาที่ต้องแก้ เปลี่ยนสถานะ และส่งออก Excel',
        viewKey: 'online_customer_cases:view',
        actions: [
          { key: 'online_customer_cases:view', label: 'ดูและส่งออกรายการเคส', shortLabel: 'ดู' },
          {
            key: 'online_customer_cases:edit',
            label: 'เพิ่ม/แก้ไข/ย้ายแท็บ/เปลี่ยนสถานะเคส',
            shortLabel: 'เพิ่ม/แก้ไข',
            tone: 'accent',
          },
          {
            key: 'online_customer_cases:delete',
            label: 'ลบเคสลูกค้า',
            shortLabel: 'ลบ',
            tone: 'danger',
          },
        ],
      },
    ],
  },
  {
    id: 'driver',
    title: '6. เมนูพนักงานขับรถ (Driver)',
    description: 'งานจัดส่งของฉัน แผนที่ลูกค้า สรุปผลการจัดส่งรายวัน และบันทึกค่าใช้จ่ายคนขับ',
    rows: [
      {
        id: 'driver_jobs',
        label: 'งานจัดส่งของฉัน',
        description: 'ดูรายการงานจัดส่งเฉพาะสายของตนเอง ถ่ายรูปและบันทึกผลการจัดส่ง (POD)',
        viewKey: 'driver_jobs:view',
        actions: [
          { key: 'driver_jobs:view', label: 'ดูรายการงานจัดส่งของตนเอง', shortLabel: 'ดูงานตนเอง' },
          {
            key: 'driver_jobs:submit',
            label: 'ถ่ายรูปและบันทึกผลการจัดส่ง (POD)',
            shortLabel: 'ส่งงาน/ถ่ายรูป',
            tone: 'accent',
          },
          {
            key: 'driver_jobs:view_all',
            label: 'สลับดูงานของคนขับทุกสาย (หัวหน้า/แอดมิน)',
            shortLabel: 'ดูทุกสาย',
          },
        ],
      },
      {
        id: 'driver_map',
        label: 'แผนที่ลูกค้า',
        description: 'ดูแผนที่พิกัดร้านค้า ลำดับจุดส่ง และเปิดนำทางสำหรับพนักงานขับรถ',
        viewKey: 'driver_map:view',
        actions: [{ key: 'driver_map:view', label: 'เข้าดูแผนที่ลูกค้า', shortLabel: 'ดูแผนที่' }],
      },
      {
        id: 'driver_summary',
        label: 'สรุปผลการจัดส่ง',
        description: 'ดูสถิติและสรุปผลการจัดส่งรายวันของพนักงานขับรถ',
        viewKey: 'driver_summary:view',
        actions: [{ key: 'driver_summary:view', label: 'เข้าดูสรุปผลการจัดส่ง', shortLabel: 'ดูสรุปผล' }],
      },
      {
        id: 'driver_expenses',
        label: 'บันทึกค่าใช้จ่าย',
        description: 'บันทึกและตรวจสอบค่าใช้จ่ายสำหรับพนักงานขับรถ',
        viewKey: 'driver_expenses:view',
        actions: [{ key: 'driver_expenses:view', label: 'เข้าใช้งานเมนูบันทึกค่าใช้จ่าย', shortLabel: 'บันทึกค่าใช้จ่าย' }],
      },
    ],
  },
  {
    id: 'lounge',
    title: '7. เมนูสื่อสารทีม (Team Lounge & Voice)',
    description: 'ห้องแชทหลายห้อง แชทส่วนตัว ส่งรูปภาพ ประชุมคุยด้วยเสียงเรียลไทม์ และเปิดเพลง YouTube ร่วมกัน',
    rows: [
      {
        id: 'chat_lounge',
        label: 'ห้องแชท ประชุมเสียง และเพลง',
        description: 'เข้าห้องแชท ทักแชทส่วนตัว ประชุมคุยด้วยเสียง สร้าง/ลบห้องแชท ขอเพลง ควบคุมคิว และดูแลข้อความ',
        viewKey: 'chat_lounge:view',
        actions: [
          { key: 'chat_lounge:view', label: 'เข้าห้องแชท ส่งข้อความ/รูปภาพ และแชทส่วนตัว', shortLabel: 'แชท/DM' },
          {
            key: 'chat_lounge:voice',
            label: 'เข้าร่วมและเปิดประชุมคุยด้วยเสียงแบบเรียลไทม์',
            shortLabel: 'ประชุมเสียง',
            tone: 'accent',
          },
          {
            key: 'chat_lounge:manage_rooms',
            label: 'สร้างห้องแชทใหม่และลบห้องที่สร้างไว้',
            shortLabel: 'สร้าง/ลบห้อง',
            tone: 'accent',
          },
          {
            key: 'chat_lounge:request_music',
            label: 'ขอเพลง YouTube เข้าคิว',
            shortLabel: 'ขอเพลง',
            tone: 'accent',
          },
          {
            key: 'chat_lounge:control_music',
            label: 'ควบคุมเพลง (เล่น/พัก/ข้าม/ลบคิว)',
            shortLabel: 'คุมเพลง',
            tone: 'accent',
          },
          {
            key: 'chat_lounge:moderate',
            label: 'ปักหมุดและลบข้อความทุกคน',
            shortLabel: 'ดูแลแชท',
            tone: 'danger',
          },
        ],
      },
    ],
  },
  {
    id: 'cashvan',
    title: '8. เมนูหน่วยรถขายเงินสด (Cashvan)',
    description: 'เบิกสินค้าขึ้นรถเชื่อมสต็อกคลัง ขายหน้ารถ เซ็ตโปรโมชั่น คืนคลังแยกของดี-ชำรุด-ยกยอด และกระทบยอดปิดรอบ',
    rows: [
      {
        id: 'cashvan_ops',
        label: 'หน่วยรถขายเงินสด (Cashvan)',
        description: 'ควบคุมสิทธิ์เบิกสินค้า อนุมัติรับ-จ่ายสโตร์ ขายหน้ารถ จัดเซ็ตโปรโมชั่น ปิดรอบคืนคลัง และตรวจรับยอดเงิน',
        viewKey: 'cashvan:view',
        actions: [
          { key: 'cashvan:view', label: 'เข้าดูภาพรวมและรายงานหน่วยรถขายเงินสด', shortLabel: 'ดู/รายงาน' },
          { key: 'cashvan:load', label: 'เปิดรอบวิ่งและขอเบิกสินค้าขึ้นรถ', shortLabel: 'เบิกขึ้นรถ', tone: 'accent' },
          { key: 'cashvan:approve_stock', label: 'สโตร์ตรวจนับและอนุมัติรับ-จ่ายสต็อกรถ', shortLabel: 'สโตร์อนุมัติ', tone: 'accent' },
          { key: 'cashvan:sell', label: 'ขายหน้ารถ ออกใบเสร็จ และยกเลิกบิล', shortLabel: 'ขายหน้ารถ', tone: 'accent' },
          { key: 'cashvan:promo_manage', label: 'สร้าง แก้ไข และเปิด-ปิดเซ็ตโปรโมชั่น', shortLabel: 'จัดโปรโมชั่น', tone: 'accent' },
          { key: 'cashvan:close_day', label: 'ส่งยอดคืนคลัง (ดี/ชำรุด/ยกยอด) และส่งยอดเงินปิดรอบ', shortLabel: 'ปิดรอบคืนคลัง' },
          { key: 'cashvan:approve_settlement', label: 'หัวหน้า/บัญชียืนยันรับเงินและปิดรอบสมบูรณ์', shortLabel: 'อนุมัติยอดเงิน', tone: 'accent' },
        ],
      },
    ],
  },
  {
    id: 'system',
    title: '9. เมนูการจัดการ (System & Management)',
    description: 'สิทธิ์ผู้ใช้งาน สายการเข้าเยี่ยม ส่งออกรายงาน ประวัติการใช้งาน และตั้งค่าระบบ',
    rows: [
      {
        id: 'users',
        label: 'สิทธิ์ผู้ใช้งาน',
        description: 'เพิ่ม/แก้ไขบัญชีผู้ใช้ สร้างบทบาทใหม่ และกำหนดสิทธิ์',
        viewKey: 'users:manage',
        actions: [{ key: 'users:manage', label: 'จัดการผู้ใช้และสิทธิ์', shortLabel: 'จัดการสิทธิ์', tone: 'accent' }],
      },
      {
        id: 'routes',
        label: 'สายการเข้าเยี่ยม',
        description: 'เพิ่ม แก้ไข และผูกพนักงานขายเข้ากับสายวิ่ง',
        viewKey: 'routes:manage',
        actions: [{ key: 'routes:manage', label: 'จัดการสายงาน', shortLabel: 'จัดการสาย' }],
      },
      {
        id: 'warehouses',
        label: 'คลังสินค้าและสิทธิ์สลับหลายคลัง',
        description: 'เพิ่ม/แก้ไขคลังสินค้าสาขา และอนุญาตให้ระดับหัวหน้างานขึ้นไปสลับดูและใช้งานข้อมูลได้ทุกคลังหรือภาพรวมทั้งบริษัท',
        viewKey: 'warehouses:manage',
        actions: [
          { key: 'warehouses:manage', label: 'จัดการทะเบียนคลังสินค้า', shortLabel: 'จัดการคลัง', tone: 'accent' },
          { key: 'warehouses:switch_all', label: 'สลับดูและใช้งานได้ทุกคลังและภาพรวม', shortLabel: 'สลับดูทุกคลัง', tone: 'accent' },
        ],
      },
      {
        id: 'location_tracking',
        label: 'ติดตามโลเคชั่น',
        description: 'ดูตำแหน่งปัจจุบันแบบเรียลไทม์และเส้นทางย้อนหลังรายวันของพนักงานขายและทีมขับรถ',
        viewKey: 'location_tracking:view',
        actions: [
          {
            key: 'location_tracking:view',
            label: 'เข้าดูแผนที่ติดตามโลเคชั่นและเส้นทางย้อนหลัง',
            shortLabel: 'ติดตามโลเคชั่น',
            tone: 'accent',
          },
        ],
      },
      {
        id: 'export',
        label: 'ส่งออกรายงาน',
        description: 'ดาวน์โหลดรายงานยอดขาย ออเดอร์ และลูกค้าเป็นไฟล์ Excel',
        viewKey: 'export:run',
        actions: [{ key: 'export:run', label: 'ส่งออกรายงานได้', shortLabel: 'ส่งออก Excel', tone: 'accent' }],
      },
      {
        id: 'audit_log',
        label: 'ประวัติการใช้งาน (Audit Log)',
        description: 'ตรวจสอบบันทึกการทำงานทุกขั้นตอน เปรียบเทียบข้อมูลก่อน–หลัง และส่งออก Excel',
        viewKey: 'audit_log:view',
        actions: [{ key: 'audit_log:view', label: 'ดูและส่งออกประวัติการใช้งาน', shortLabel: 'ดู Audit Log', tone: 'accent' }],
      },
      {
        id: 'settings',
        label: 'ตั้งค่าระบบ',
        description: 'เชื่อม Google Sheets, Drive โฟลเดอร์รูป และ LINE แจ้งเตือน',
        viewKey: 'settings:manage',
        actions: [{ key: 'settings:manage', label: 'ตั้งค่าระบบได้', shortLabel: 'ตั้งค่าระบบ', tone: 'danger' }],
      },
    ],
  },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_MODULES.flatMap((m) =>
  m.rows.flatMap((r) => r.actions.map((a) => a.key))
);

const VALID_PERMISSION_SET = new Set<string>(ALL_PERMISSION_KEYS);

export const DATA_SCOPE_DEFS: Array<{
  key: DataScopeKey;
  label: string;
  description: string;
  ownLabel: string;
  teamLabel: string;
  allLabel: string;
}> = [
  {
    key: 'sales',
    label: 'ขอบเขตข้อมูลงานขาย',
    description: 'ควบคุมการมองเห็นยอดขาย ออเดอร์ ลูกค้า เช็คอิน และรายงานขาย',
    ownLabel: 'เฉพาะของตนเอง',
    teamLabel: 'เฉพาะทีมของฉัน',
    allLabel: 'ทั้งบริษัท',
  },
  {
    key: 'expenses',
    label: 'ขอบเขตข้อมูลค่าใช้จ่าย',
    description: 'ควบคุมการมองเห็นรายการบันทึกค่าใช้จ่ายและค่าน้ำมัน',
    ownLabel: 'เฉพาะของตนเอง',
    teamLabel: 'เฉพาะทีมของฉัน',
    allLabel: 'ทั้งบริษัท',
  },
];

export const TEAM_GROUP_OPTIONS: Array<{ value: TeamGroup; label: string; shortLabel: string }> = [
  { value: 'management', label: 'ผู้บริหาร / จัดการระบบ', shortLabel: 'ผู้บริหาร' },
  { value: 'sales', label: 'ฝ่ายขาย / เซลล์ (แสดงในตัวเลือกเซลล์)', shortLabel: 'ฝ่ายขาย' },
  { value: 'delivery', label: 'ทีมจัดส่ง / โลจิสติกส์ (แสดงในตัวเลือกคนขับ)', shortLabel: 'ทีมจัดส่ง' },
  { value: 'online', label: 'ฝ่ายแอดมินออนไลน์', shortLabel: 'แอดมินออนไลน์' },
  { value: 'store', label: 'ฝ่ายสโตร์ / คลังสินค้า', shortLabel: 'สโตร์' },
  { value: 'accounting', label: 'ฝ่ายบัญชี / การเงิน', shortLabel: 'บัญชี/การเงิน' },
  { value: 'general', label: 'ทั่วไป / ตรวจสอบ', shortLabel: 'ทั่วไป' },
];

export const ROLE_COLOR_OPTIONS: Array<{
  value: RoleColorTone;
  label: string;
  dotClass: string;
  textClass: string;
  subtleBgClass: string;
}> = [
  { value: 'purple', label: 'ม่วง (ผู้ดูแล)', dotClass: 'bg-purple-600', textClass: 'text-purple-700', subtleBgClass: 'bg-purple-50' },
  { value: 'indigo', label: 'คราม (ผู้จัดการ)', dotClass: 'bg-indigo-600', textClass: 'text-indigo-700', subtleBgClass: 'bg-indigo-50' },
  { value: 'teal', label: 'เขียวน้ำทะเล (หัวหน้างาน / สโตร์)', dotClass: 'bg-teal-600', textClass: 'text-teal-700', subtleBgClass: 'bg-teal-50' },
  { value: 'blue', label: 'น้ำเงิน (งานขาย Pre-Order)', dotClass: 'bg-blue-600', textClass: 'text-blue-700', subtleBgClass: 'bg-blue-50' },
  { value: 'cyan', label: 'ฟ้า (งานขาย Motocycle)', dotClass: 'bg-cyan-600', textClass: 'text-cyan-700', subtleBgClass: 'bg-cyan-50' },
  { value: 'amber', label: 'ส้มอำพัน (จัดส่ง)', dotClass: 'bg-amber-600', textClass: 'text-amber-700', subtleBgClass: 'bg-amber-50' },
  { value: 'emerald', label: 'เขียว (ออนไลน์)', dotClass: 'bg-emerald-600', textClass: 'text-emerald-700', subtleBgClass: 'bg-emerald-50' },
  { value: 'rose', label: 'แดงอมชมพู (บัญชี)', dotClass: 'bg-rose-600', textClass: 'text-rose-700', subtleBgClass: 'bg-rose-50' },
  { value: 'slate', label: 'เทาเข้ม (ตรวจสอบ)', dotClass: 'bg-slate-600', textClass: 'text-slate-700', subtleBgClass: 'bg-slate-100' },
];

export function getRoleColorStyle(tone?: RoleColorTone | string) {
  return (
    ROLE_COLOR_OPTIONS.find((c) => c.value === tone) ||
    ROLE_COLOR_OPTIONS[ROLE_COLOR_OPTIONS.length - 1]
  );
}

export function getTeamGroupLabel(team?: TeamGroup | string): string {
  return TEAM_GROUP_OPTIONS.find((t) => t.value === team)?.shortLabel || 'ทั่วไป';
}

// ============================================================
// Built-in Default Role Templates
// ============================================================

const DEFAULT_SALES_PERMISSIONS: PermissionKey[] = [
  'dashboard:view',
  'orders:view',
  'orders:create',
  'orders:edit',
  'orders:update_status',
  'sales_billing:view',
  'sales_billing:edit',
  'customer_receivables:view',
  'customers:view',
  'customers:create',
  'customers:edit',
  'checkin:view',
  'checkin:create',
  'checkin:edit',
  'expenses:view',
  'expenses:create',
  'expenses:edit',
  'online_delivery:view',
  'online_customer_cases:view',
  'cashvan:view',
  'cashvan:load',
  'cashvan:sell',
  'cashvan:close_day',
  'chat_lounge:view',
  'chat_lounge:voice',
  'chat_lounge:request_music',
];

const DEFAULT_SUPERVISOR_PERMISSIONS: PermissionKey[] = [
  'dashboard:view',
  'orders:view',
  'orders:create',
  'orders:edit',
  'orders:update_status',
  'sales_billing:view',
  'sales_billing:edit',
  'customer_receivables:view',
  'customer_receivables:collect',
  'customers:view',
  'customers:create',
  'customers:edit',
  'checkin:view',
  'checkin:create',
  'checkin:edit',
  'expenses:view',
  'expenses:create',
  'expenses:edit',
  'logistics_dashboard:view',
  'logistics:view',
  'logistics:edit',
  'fleet_vehicles:view',
  'maintenance:view',
  'deposits:view',
  'hired_vehicles:view',
  'partner_trip_fees:view',
  'company_trip_fees:view',
  'hired_transfer_slips:view',
  'online_delivery:view',
  'online_delivery:check',
  'online_customer_cases:view',
  'online_customer_cases:edit',
  'driver_jobs:view',
  'driver_jobs:view_all',
  'driver_map:view',
  'driver_summary:view',
  'driver_expenses:view',
  'store_inventory:view',
  'store_inventory:inbound',
  'store_inventory:outbound',
  'store_inventory:manage',
  'store_daily_stock:view',
  'store_daily_stock:edit',
  'store_warehouse_sales:view',
  'store_warehouse_sales:edit',
  'store_paper_purchase:view',
  'store_paper_purchase:edit',
  'store_transfers:view',
  'store_transfers:create',
  'store_transfers:receive',
  'cashvan:view',
  'cashvan:load',
  'cashvan:approve_stock',
  'cashvan:sell',
  'cashvan:promo_manage',
  'cashvan:close_day',
  'cashvan:approve_settlement',
  'users:manage',
  'routes:manage',
  'location_tracking:view',
  'export:run',
  'audit_log:view',
  'chat_lounge:view',
  'chat_lounge:voice',
  'chat_lounge:manage_rooms',
  'chat_lounge:request_music',
  'chat_lounge:control_music',
  'chat_lounge:moderate',
].filter((p): p is PermissionKey => VALID_PERMISSION_SET.has(p)) as PermissionKey[];

export const DEFAULT_ROLES: RoleDefinition[] = [
  {
    id: 'admin',
    name: 'ผู้ดูแลระบบสูงสุด (Admin)',
    description: 'สิทธิ์เต็มทุกเมนูและการกระทำ จัดการผู้ใช้งาน บทบาท และตั้งค่าระบบทั้งหมด',
    color: 'purple',
    isSystem: true,
    baseTeam: 'management',
    permissions: [...ALL_PERMISSION_KEYS],
    scopes: { sales: 'all', expenses: 'all' },
  },
  {
    id: 'manager',
    name: 'ผู้จัดการฝ่ายขาย (Manager)',
    description: 'ดูและจัดการข้อมูลทั้งบริษัท อัปเดตสถานะออเดอร์ โลจิสติกส์ เมนูแอดมินออนไลน์ พนักงานขับรถ สโตร์ และส่งออกรายงานได้',
    color: 'indigo',
    isSystem: true,
    baseTeam: 'management',
    permissions: [...ALL_PERMISSION_KEYS],
    scopes: { sales: 'all', expenses: 'all' },
  },
  {
    id: 'supervisor',
    name: 'หัวหน้างาน (Supervisor)',
    description: 'กำกับดูแลทีมขายและงานปฏิบัติการทั้งบริษัท ตรวจเช็คอิน ค่าใช้จ่าย ดูแผนจัดส่ง เมนูแอดมินออนไลน์ พนักงานขับรถ สโตร์ และส่งออกรายงานได้',
    color: 'teal',
    isSystem: true,
    baseTeam: 'management',
    permissions: [...DEFAULT_SUPERVISOR_PERMISSIONS],
    scopes: { sales: 'all', expenses: 'all' },
  },
  {
    id: 'supervisor_preorder',
    name: 'หัวหน้างาน ( Pre-Order )',
    description: 'หัวหน้างานฝ่ายขาย Pre-Order ดูและจัดการออเดอร์ ยอดขาย ลูกค้า เช็คอิน และค่าใช้จ่ายเฉพาะทีม Pre-Order พร้อมเข้าถึงเมนูโลจิสติกส์ แอดมินออนไลน์ สโตร์ และส่งออกรายงานได้',
    color: 'blue',
    isSystem: true,
    baseTeam: 'management',
    permissions: [...DEFAULT_SUPERVISOR_PERMISSIONS],
    scopes: { sales: 'team', expenses: 'team' },
  },
  {
    id: 'supervisor_motorcycle',
    name: 'หัวหน้างาน ( Motocycle )',
    description: 'หัวหน้างานฝ่ายขาย Motocycle ดูและจัดการออเดอร์ ยอดขาย ลูกค้า เช็คอิน และค่าใช้จ่ายเฉพาะทีม Motocycle พร้อมเข้าถึงเมนูโลจิสติกส์ แอดมินออนไลน์ สโตร์ และส่งออกรายงานได้',
    color: 'cyan',
    isSystem: true,
    baseTeam: 'management',
    permissions: [...DEFAULT_SUPERVISOR_PERMISSIONS],
    scopes: { sales: 'team', expenses: 'team' },
  },
  {
    id: 'sales_preorder',
    name: 'พนักงานขาย ( Pre-Order )',
    description: 'พนักงานขายรับออเดอร์ล่วงหน้า (Pre-Order) ลงออเดอร์ จัดการลูกค้า เช็คอินร้านค้า และบันทึกค่าใช้จ่ายเฉพาะส่วนของตนเอง',
    color: 'blue',
    isSystem: true,
    baseTeam: 'sales',
    permissions: [...DEFAULT_SALES_PERMISSIONS],
    scopes: { sales: 'own', expenses: 'own' },
  },
  {
    id: 'sales_motorcycle',
    name: 'พนักงานขาย ( Motocycle )',
    description: 'พนักงานขายหน่วยรถจักรยานยนต์ (Motocycle) ลงออเดอร์ จัดการลูกค้า เช็คอินร้านค้า และบันทึกค่าใช้จ่ายเฉพาะส่วนของตนเอง',
    color: 'cyan',
    isSystem: true,
    baseTeam: 'sales',
    permissions: [...DEFAULT_SALES_PERMISSIONS],
    scopes: { sales: 'own', expenses: 'own' },
  },
  {
    id: 'delivery',
    name: 'ทีมจัดส่ง (Delivery)',
    description: 'เข้าถึงระบบโลจิสติกส์ แผนงานจัดส่ง กองรถ บำรุงรักษา รถเงินสด สลิปโอนรถเงินสด เงินประกัน เมนูพนักงานขับรถ และดูงานแอดมินออนไลน์',
    color: 'amber',
    isSystem: true,
    baseTeam: 'delivery',
    permissions: [
      'logistics_dashboard:view',
      'logistics:view',
      'logistics:edit',
      'fleet_vehicles:view',
      'fleet_vehicles:edit',
      'maintenance:view',
      'maintenance:edit',
      'sales_billing:view',
      'sales_billing:edit',
      'deposits:view',
      'deposits:edit',
      'hired_vehicles:view',
      'hired_vehicles:edit',
      'partner_trip_fees:view',
      'partner_trip_fees:edit',
      'company_trip_fees:view',
      'company_trip_fees:edit',
      'hired_transfer_slips:view',
      'hired_transfer_slips:edit',
      'hired_transfer_slips:delete',
      'online_delivery:view',
      'online_customer_cases:view',
      'driver_jobs:view',
      'driver_jobs:submit',
      'driver_jobs:view_all',
      'driver_map:view',
      'driver_summary:view',
      'driver_expenses:view',
      'chat_lounge:view',
      'chat_lounge:voice',
      'chat_lounge:request_music',
    ],
    scopes: { sales: 'own', expenses: 'own' },
  },
  {
    id: 'driver',
    name: 'พนักงานขับรถ (Driver)',
    description: 'ล็อกอินดูงานจัดส่งของฉันในสายตนเอง แผนที่ลูกค้า สรุปผลการจัดส่ง และบันทึกค่าใช้จ่าย พร้อมถ่ายรูปยืนยันการจัดส่ง (POD)',
    color: 'amber',
    isSystem: true,
    baseTeam: 'delivery',
    permissions: [
      'driver_jobs:view',
      'driver_jobs:submit',
      'driver_map:view',
      'driver_summary:view',
      'driver_expenses:view',
      'cashvan:view',
      'cashvan:load',
      'cashvan:sell',
      'cashvan:close_day',
      'chat_lounge:view',
      'chat_lounge:voice',
      'chat_lounge:request_music',
    ],
    scopes: { sales: 'own', expenses: 'own' },
  },
  {
    id: 'online_admin',
    name: 'แอดมินงานออนไลน์ (Online Admin)',
    description: 'จัดการเมนูแอดมินออนไลน์ ตรวจสอบการจัดส่ง กดเปลี่ยนสถานะ "เช็คแล้ว" บันทึกเคสลูกค้า ดูแผนจัดส่ง พนักงานขับรถ และส่งออกรายงาน',
    color: 'emerald',
    isSystem: true,
    baseTeam: 'online',
    permissions: [
      'online_delivery:view',
      'online_delivery:check',
      'online_customer_cases:view',
      'online_customer_cases:edit',
      'online_customer_cases:delete',
      'logistics_dashboard:view',
      'logistics:view',
      'sales_billing:view',
      'driver_jobs:view',
      'driver_jobs:view_all',
      'driver_map:view',
      'driver_summary:view',
      'driver_expenses:view',
      'export:run',
      'chat_lounge:view',
      'chat_lounge:voice',
      'chat_lounge:request_music',
    ],
    scopes: { sales: 'all', expenses: 'own' },
  },
  {
    id: 'store',
    name: 'สโตร์ (Store)',
    description: 'เข้าใช้งานเมนูสโตร์ ตรวจนับสต๊อครายวัน ขายหน้าโกดัง และรับซื้อกระดาษรองน้ำ',
    color: 'teal',
    isSystem: true,
    baseTeam: 'store',
    permissions: [
      'store_inventory:view',
      'store_inventory:inbound',
      'store_inventory:outbound',
      'store_inventory:manage',
      'store_daily_stock:view',
      'store_daily_stock:edit',
      'store_warehouse_sales:view',
      'store_warehouse_sales:edit',
      'store_paper_purchase:view',
      'store_paper_purchase:edit',
      'store_transfers:view',
      'store_transfers:create',
      'store_transfers:receive',
      'cashvan:view',
      'cashvan:approve_stock',
      'chat_lounge:view',
      'chat_lounge:voice',
      'chat_lounge:request_music',
    ],
    scopes: { sales: 'own', expenses: 'own' },
  },
  {
    id: 'accounting',
    name: 'ฝ่ายบัญชี / การเงิน (Accounting)',
    description: 'ตรวจสอบยอดขาย ออเดอร์ คิวเปิดบิล ค่าใช้จ่าย เงินประกัน ค่ารถเงินสด ค่าเที่ยวรถ สลิปโอนรถเงินสด เมนูแอดมินออนไลน์ เมนูสโตร์ และส่งออกรายงาน Excel',
    color: 'rose',
    isSystem: true,
    baseTeam: 'accounting',
    permissions: [
      'dashboard:view',
      'orders:view',
      'customers:view',
      'expenses:view',
      'logistics_dashboard:view',
      'logistics:view',
      'fleet_vehicles:view',
      'maintenance:view',
      'sales_billing:view',
      'sales_billing:edit',
      'customer_receivables:view',
      'customer_receivables:collect',
      'deposits:view',
      'hired_vehicles:view',
      'partner_trip_fees:view',
      'partner_trip_fees:edit',
      'company_trip_fees:view',
      'company_trip_fees:edit',
      'hired_transfer_slips:view',
      'hired_transfer_slips:edit',
      'online_delivery:view',
      'online_delivery:check',
      'online_customer_cases:view',
      'store_inventory:view',
      'store_daily_stock:view',
      'store_warehouse_sales:view',
      'store_paper_purchase:view',
      'store_transfers:view',
      'cashvan:view',
      'cashvan:approve_settlement',
      'export:run',
      'audit_log:view',
      'chat_lounge:view',
      'chat_lounge:voice',
      'chat_lounge:request_music',
    ],
    scopes: { sales: 'all', expenses: 'all' },
  },
  {
    id: 'viewer',
    name: 'ผู้ตรวจสอบ (Viewer)',
    description: 'ดูข้อมูลภาพรวม ออเดอร์ โลจิสติกส์ การเงิน-ค่าใช้จ่าย เมนูแอดมินออนไลน์ พนักงานขับรถ สโตร์ และส่งออกรายงานแบบอ่านอย่างเดียว',
    color: 'slate',
    isSystem: true,
    baseTeam: 'general',
    permissions: [
      'dashboard:view',
      'orders:view',
      'customers:view',
      'checkin:view',
      'expenses:view',
      'logistics_dashboard:view',
      'logistics:view',
      'fleet_vehicles:view',
      'maintenance:view',
      'sales_billing:view',
      'customer_receivables:view',
      'deposits:view',
      'hired_vehicles:view',
      'partner_trip_fees:view',
      'company_trip_fees:view',
      'hired_transfer_slips:view',
      'online_delivery:view',
      'online_customer_cases:view',
      'driver_map:view',
      'driver_summary:view',
      'driver_expenses:view',
      'store_inventory:view',
      'store_daily_stock:view',
      'store_warehouse_sales:view',
      'store_paper_purchase:view',
      'store_transfers:view',
      'cashvan:view',
      'export:run',
      'chat_lounge:view',
      'chat_lounge:voice',
    ],
    scopes: { sales: 'all', expenses: 'all' },
  },
];

// ============================================================
// Module-level Active Registry (kept synced from App state)
// Allows deep helpers to resolve dynamic roles even if roles prop is omitted
// ============================================================

let activeRolesRegistry: RoleDefinition[] = DEFAULT_ROLES;
let activeStaffRegistry: StaffUser[] = [];

export function setActiveRolesRegistry(roles: RoleDefinition[]): void {
  activeRolesRegistry = mergeRolesWithDefaults(roles);
}

export function getActiveRolesRegistry(): RoleDefinition[] {
  return activeRolesRegistry;
}

export function setActiveStaffRegistry(staff: StaffUser[]): void {
  activeStaffRegistry = Array.isArray(staff) ? staff : [];
}

export function getActiveStaffRegistry(): StaffUser[] {
  return activeStaffRegistry;
}

export function sanitizePermissionsList(raw: unknown): PermissionKey[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<PermissionKey>();
  for (const item of raw) {
    const key = String(item || '').trim();
    if (VALID_PERMISSION_SET.has(key)) {
      unique.add(key as PermissionKey);
    }
  }
  return Array.from(unique);
}

function sanitizeSingleScope(raw: unknown, fallback: DataScope): DataScope {
  if (raw === 'all' || raw === 'team' || raw === 'own') return raw;
  return fallback;
}

export function sanitizeScopesMap(
  raw: unknown,
  fallback: Record<DataScopeKey, DataScope> = { sales: 'own', expenses: 'own' }
): Record<DataScopeKey, DataScope> {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    sales: sanitizeSingleScope(obj.sales, fallback.sales),
    expenses: sanitizeSingleScope(obj.expenses, fallback.expenses),
  };
}

export function sanitizeTeamGroup(raw: unknown, fallback: TeamGroup = 'general'): TeamGroup {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'sales' ||
    val === 'delivery' ||
    val === 'online' ||
    val === 'store' ||
    val === 'accounting' ||
    val === 'management' ||
    val === 'general'
  ) {
    return val;
  }
  return fallback;
}

export function sanitizeRoleColor(raw: unknown, fallback: RoleColorTone = 'slate'): RoleColorTone {
  const val = String(raw || '').trim().toLowerCase();
  if (
    val === 'purple' ||
    val === 'indigo' ||
    val === 'teal' ||
    val === 'blue' ||
    val === 'cyan' ||
    val === 'amber' ||
    val === 'emerald' ||
    val === 'rose' ||
    val === 'slate'
  ) {
    return val;
  }
  return fallback;
}

export function sanitizeAllowedWarehouseIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const clean = String(item || '').trim();
    if (!clean || clean === 'all') continue;
    const key = clean.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

export function parsePermissionOverridesJson(raw: unknown): UserPermissionOverrides | undefined {
  if (!raw) return undefined;
  let parsed: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Safe default-deny fallback on malformed JSON
      return undefined;
    }
  }
  if (!parsed || typeof parsed !== 'object') return undefined;

  const grant = sanitizePermissionsList(parsed.grant);
  const revoke = sanitizePermissionsList(parsed.revoke);
  const scopes: Partial<Record<DataScopeKey, DataScope>> = {};
  if (parsed.scopes && typeof parsed.scopes === 'object') {
    if (
      parsed.scopes.sales === 'own' ||
      parsed.scopes.sales === 'team' ||
      parsed.scopes.sales === 'all'
    ) {
      scopes.sales = parsed.scopes.sales;
    }
    if (
      parsed.scopes.expenses === 'own' ||
      parsed.scopes.expenses === 'team' ||
      parsed.scopes.expenses === 'all'
    ) {
      scopes.expenses = parsed.scopes.expenses;
    }
  }
  const allowedWarehouseIds = sanitizeAllowedWarehouseIds(parsed.allowedWarehouseIds);

  if (
    grant.length === 0 &&
    revoke.length === 0 &&
    Object.keys(scopes).length === 0 &&
    allowedWarehouseIds.length === 0
  ) {
    return undefined;
  }

  const out: UserPermissionOverrides = {};
  if (grant.length > 0) out.grant = grant;
  if (revoke.length > 0) out.revoke = revoke;
  if (Object.keys(scopes).length > 0) out.scopes = scopes;
  if (allowedWarehouseIds.length > 0) out.allowedWarehouseIds = allowedWarehouseIds;
  return out;
}

export function serializePermissionOverrides(overrides?: UserPermissionOverrides): string {
  const cleaned = parsePermissionOverridesJson(overrides);
  if (!cleaned) return '';
  return JSON.stringify(cleaned);
}

/**
 * Strips redundant overrides that already match the user's assigned role
 * so sparse diff stays clean and live role inheritance stays predictable.
 */
export function normalizeUserOverridesAgainstRole(
  overrides: UserPermissionOverrides | undefined,
  roleDef: RoleDefinition
): UserPermissionOverrides | undefined {
  if (!overrides) return undefined;
  const rolePermSet = new Set(roleDef.permissions);

  // Admin role is locked to full access
  if (roleDef.id === 'admin') {
    return undefined;
  }

  const grant = sanitizePermissionsList(overrides.grant).filter((p) => !rolePermSet.has(p));
  const revoke = sanitizePermissionsList(overrides.revoke).filter((p) => rolePermSet.has(p));

  const scopes: Partial<Record<DataScopeKey, DataScope>> = {};
  if (overrides.scopes?.sales && overrides.scopes.sales !== roleDef.scopes.sales) {
    scopes.sales = overrides.scopes.sales;
  }
  if (overrides.scopes?.expenses && overrides.scopes.expenses !== roleDef.scopes.expenses) {
    scopes.expenses = overrides.scopes.expenses;
  }

  const hasAllWhAccess =
    (rolePermSet.has('warehouses:switch_all') && !revoke.includes('warehouses:switch_all')) ||
    grant.includes('warehouses:switch_all');
  const allowedWarehouseIds = hasAllWhAccess
    ? []
    : sanitizeAllowedWarehouseIds(overrides.allowedWarehouseIds);

  if (
    grant.length === 0 &&
    revoke.length === 0 &&
    Object.keys(scopes).length === 0 &&
    allowedWarehouseIds.length === 0
  ) {
    return undefined;
  }

  const out: UserPermissionOverrides = {};
  if (grant.length > 0) out.grant = grant;
  if (revoke.length > 0) out.revoke = revoke;
  if (Object.keys(scopes).length > 0) out.scopes = scopes;
  if (allowedWarehouseIds.length > 0) out.allowedWarehouseIds = allowedWarehouseIds;
  return out;
}

const LEGACY_PERMISSION_MIGRATION_CUTOFF = '2026-12-03T02:00:00.000Z';
const DRIVER_STORE_MIGRATION_CUTOFF = '2026-12-07T03:00:00.000Z';
const STORE_STOCK_EDIT_MIGRATION_CUTOFF = '2026-12-08T12:00:00.000Z';
const DRIVER_EXPENSES_MIGRATION_CUTOFF = '2026-12-09T00:00:00.000Z';
const STORE_WAREHOUSE_SALES_MIGRATION_CUTOFF = '2026-12-10T00:00:00.000Z';
const STORE_PAPER_PURCHASE_MIGRATION_CUTOFF = '2026-12-11T00:00:00.000Z';
const AUDIT_LOG_MIGRATION_CUTOFF = '2026-12-12T00:00:00.000Z';
const CHAT_LOUNGE_MIGRATION_CUTOFF = '2026-12-13T00:00:00.000Z';
const FINANCE_AND_VOICE_MIGRATION_CUTOFF = '2026-12-13T12:00:00.000Z';
const LOCATION_TRACKING_MIGRATION_CUTOFF = '2026-12-17T00:00:00.000Z';
const CUSTOMER_RECEIVABLES_MIGRATION_CUTOFF = '2026-12-18T00:00:00.000Z';
const MULTI_WAREHOUSE_MIGRATION_CUTOFF = '2026-12-23T12:00:00.000Z';

export function getDefaultRoleTemplate(roleId: string): RoleDefinition | undefined {
  const cleanId = String(roleId || '').trim().toLowerCase();
  const found = DEFAULT_ROLES.find((r) => r.id.toLowerCase() === cleanId);
  if (!found) return undefined;
  return {
    ...found,
    permissions: [...found.permissions],
    scopes: { ...found.scopes },
  };
}

function migrateLegacyRolePermissions(
  permissions: PermissionKey[],
  updatedAt?: string,
  roleId?: string
): PermissionKey[] {
  const next = new Set<PermissionKey>(permissions);
  const cleanRoleId = String(roleId || '').trim().toLowerCase();
  const hasExplicitLegacyKeys = permissions.some(
    (p) => p.startsWith('hired_transfer_slips:') || p.startsWith('online_customer_cases:')
  );

  // Roles saved before 2026-12-03 inherit hired_transfer_slips / online_customer_cases / driver_jobs defaults
  if (!hasExplicitLegacyKeys && (!updatedAt || updatedAt < LEGACY_PERMISSION_MIGRATION_CUTOFF)) {
    if (next.has('hired_vehicles:view')) {
      next.add('hired_transfer_slips:view');
    }
    if (next.has('hired_vehicles:edit')) {
      next.add('hired_transfer_slips:view');
      next.add('hired_transfer_slips:edit');
      next.add('hired_transfer_slips:delete');
    }
    if (next.has('online_delivery:view')) {
      next.add('online_customer_cases:view');
    }
    if (next.has('online_delivery:check')) {
      next.add('online_customer_cases:view');
      next.add('online_customer_cases:edit');
      next.add('online_customer_cases:delete');
      next.add('driver_jobs:view');
      next.add('driver_jobs:view_all');
    }
    if (next.has('logistics:edit')) {
      next.add('driver_jobs:view');
      next.add('driver_jobs:submit');
      next.add('driver_jobs:view_all');
    }
  }

  // Roles saved before 2026-12-07 inherit driver_map:view, driver_summary:view, and store_daily_stock:view cleanly
  const hasExplicitDriverStoreKeys = permissions.some(
    (p) => p === 'driver_map:view' || p === 'driver_summary:view' || p === 'store_daily_stock:view'
  );
  if (!hasExplicitDriverStoreKeys && (!updatedAt || updatedAt < DRIVER_STORE_MIGRATION_CUTOFF)) {
    if (next.has('driver_jobs:view')) {
      next.add('driver_map:view');
      next.add('driver_summary:view');
    }
    if (next.has('dashboard:view') && next.has('logistics_dashboard:view') && next.has('export:run')) {
      next.add('store_daily_stock:view');
    }
  }

  // Roles saved before store_daily_stock:edit was introduced inherit up-to-date Store counting permissions cleanly
  const hasExplicitStoreEdit = permissions.includes('store_daily_stock:edit');
  if (!hasExplicitStoreEdit && (!updatedAt || updatedAt < STORE_STOCK_EDIT_MIGRATION_CUTOFF)) {
    if (cleanRoleId === 'store') {
      next.add('store_daily_stock:view');
      next.add('store_daily_stock:edit');
    } else if (
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      (next.has('store_daily_stock:view') && next.has('logistics:edit'))
    ) {
      next.add('store_daily_stock:view');
      next.add('store_daily_stock:edit');
    } else if (cleanRoleId === 'accounting' || cleanRoleId === 'viewer') {
      next.add('store_daily_stock:view');
    }
  }

  // Roles saved before driver_expenses:view was introduced inherit it cleanly for driver-enabled roles
  const hasExplicitDriverExpenses = permissions.includes('driver_expenses:view');
  if (!hasExplicitDriverExpenses && (!updatedAt || updatedAt < DRIVER_EXPENSES_MIGRATION_CUTOFF)) {
    if (next.has('driver_jobs:view') || next.has('driver_summary:view')) {
      next.add('driver_expenses:view');
    }
  }

  // Roles saved before store_warehouse_sales was introduced inherit it cleanly from store_daily_stock
  const hasExplicitWarehouseSales =
    permissions.includes('store_warehouse_sales:view') ||
    permissions.includes('store_warehouse_sales:edit');
  if (
    !hasExplicitWarehouseSales &&
    (!updatedAt || updatedAt < STORE_WAREHOUSE_SALES_MIGRATION_CUTOFF)
  ) {
    if (next.has('store_daily_stock:edit') || cleanRoleId === 'store') {
      next.add('store_warehouse_sales:view');
      next.add('store_warehouse_sales:edit');
    } else if (next.has('store_daily_stock:view')) {
      next.add('store_warehouse_sales:view');
    }
  }

  // Roles saved before store_paper_purchase was introduced inherit it cleanly from store permissions
  const hasExplicitPaperPurchase =
    permissions.includes('store_paper_purchase:view') ||
    permissions.includes('store_paper_purchase:edit');
  if (
    !hasExplicitPaperPurchase &&
    (!updatedAt || updatedAt < STORE_PAPER_PURCHASE_MIGRATION_CUTOFF)
  ) {
    if (
      next.has('store_warehouse_sales:edit') ||
      next.has('store_daily_stock:edit') ||
      cleanRoleId === 'store'
    ) {
      next.add('store_paper_purchase:view');
      next.add('store_paper_purchase:edit');
    } else if (next.has('store_warehouse_sales:view') || next.has('store_daily_stock:view')) {
      next.add('store_paper_purchase:view');
    }
  }

  // Roles saved before audit_log:view was introduced inherit it cleanly for management & accounting roles
  const hasExplicitAuditLog = permissions.includes('audit_log:view');
  if (!hasExplicitAuditLog && (!updatedAt || updatedAt < AUDIT_LOG_MIGRATION_CUTOFF)) {
    if (
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      cleanRoleId === 'accounting' ||
      next.has('users:manage')
    ) {
      next.add('audit_log:view');
    }
  }

  // Roles saved before location_tracking:view was introduced inherit it for management & logistics supervisors
  const hasExplicitLocationTracking = permissions.includes('location_tracking:view');
  if (
    !hasExplicitLocationTracking &&
    (!updatedAt || updatedAt < LOCATION_TRACKING_MIGRATION_CUTOFF)
  ) {
    if (
      cleanRoleId === 'admin' ||
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      cleanRoleId === 'delivery' ||
      next.has('users:manage')
    ) {
      next.add('location_tracking:view');
    }
  }

  // Roles saved before Team Chat Lounge was introduced inherit agreed defaults
  const hasExplicitChatLounge = permissions.some((p) => p.startsWith('chat_lounge:'));
  if (!hasExplicitChatLounge && (!updatedAt || updatedAt < CHAT_LOUNGE_MIGRATION_CUTOFF)) {
    next.add('chat_lounge:view');
    if (
      cleanRoleId === 'admin' ||
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      next.has('users:manage')
    ) {
      next.add('chat_lounge:voice');
      next.add('chat_lounge:manage_rooms');
      next.add('chat_lounge:request_music');
      next.add('chat_lounge:control_music');
      next.add('chat_lounge:moderate');
    } else if (cleanRoleId !== 'viewer') {
      next.add('chat_lounge:voice');
      next.add('chat_lounge:request_music');
    } else {
      next.add('chat_lounge:voice');
    }
  }

  // Roles saved before dedicated Finance (sales_billing / trip_fees) & Voice/Room permissions were introduced
  const hasExplicitFinanceOrVoiceKeys = permissions.some(
    (p) =>
      p.startsWith('sales_billing:') ||
      p.startsWith('partner_trip_fees:') ||
      p.startsWith('company_trip_fees:') ||
      p === 'chat_lounge:voice' ||
      p === 'chat_lounge:manage_rooms'
  );
  if (
    !hasExplicitFinanceOrVoiceKeys &&
    (!updatedAt || updatedAt < FINANCE_AND_VOICE_MIGRATION_CUTOFF)
  ) {
    if (next.has('orders:view') || next.has('logistics:view')) {
      next.add('sales_billing:view');
    }
    if (
      next.has('orders:edit') ||
      next.has('orders:update_status') ||
      next.has('logistics:edit') ||
      cleanRoleId === 'accounting'
    ) {
      next.add('sales_billing:view');
      next.add('sales_billing:edit');
    }
    if (next.has('hired_vehicles:view')) {
      next.add('partner_trip_fees:view');
      next.add('company_trip_fees:view');
    }
    if (next.has('hired_vehicles:edit') || cleanRoleId === 'accounting') {
      next.add('partner_trip_fees:view');
      next.add('partner_trip_fees:edit');
      next.add('company_trip_fees:view');
      next.add('company_trip_fees:edit');
    }
    if (next.has('chat_lounge:view')) {
      next.add('chat_lounge:voice');
    }
    if (
      next.has('chat_lounge:moderate') ||
      next.has('users:manage') ||
      cleanRoleId === 'admin' ||
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle'
    ) {
      next.add('chat_lounge:manage_rooms');
    }
  }

  // Roles saved before customer_receivables was introduced inherit view/collect cleanly
  const hasExplicitReceivablesKeys = permissions.some((p) =>
    p.startsWith('customer_receivables:')
  );
  if (
    !hasExplicitReceivablesKeys &&
    (!updatedAt || updatedAt < CUSTOMER_RECEIVABLES_MIGRATION_CUTOFF)
  ) {
    if (
      cleanRoleId === 'admin' ||
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      cleanRoleId === 'accounting'
    ) {
      next.add('customer_receivables:view');
      next.add('customer_receivables:collect');
    } else if (
      cleanRoleId === 'sales_preorder' ||
      cleanRoleId === 'sales_motorcycle' ||
      cleanRoleId === 'viewer' ||
      next.has('orders:view')
    ) {
      next.add('customer_receivables:view');
    }
  }

  // Roles saved before multi-warehouse was introduced inherit warehouse & transfer permissions cleanly
  const hasExplicitWarehouseKeys = permissions.some(
    (p) => p.startsWith('warehouses:') || p.startsWith('store_transfers:')
  );
  if (
    !hasExplicitWarehouseKeys &&
    (!updatedAt || updatedAt < MULTI_WAREHOUSE_MIGRATION_CUTOFF)
  ) {
    if (cleanRoleId === 'admin' || cleanRoleId === 'manager') {
      next.add('warehouses:manage');
      next.add('warehouses:switch_all');
      next.add('store_transfers:view');
      next.add('store_transfers:create');
      next.add('store_transfers:receive');
    } else if (
      cleanRoleId === 'store' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      next.has('store_daily_stock:edit')
    ) {
      next.add('store_transfers:view');
      next.add('store_transfers:create');
      next.add('store_transfers:receive');
    } else if (
      cleanRoleId === 'accounting' ||
      cleanRoleId === 'viewer' ||
      next.has('store_daily_stock:view')
    ) {
      next.add('store_transfers:view');
    }
  }

  // Roles saved before store_inventory (Inbound/Outbound) was introduced inherit permissions cleanly
  const hasExplicitStoreInventoryKeys = permissions.some((p) => p.startsWith('store_inventory:'));
  if (!hasExplicitStoreInventoryKeys) {
    if (cleanRoleId === 'admin' || cleanRoleId === 'manager') {
      next.add('store_inventory:view');
      next.add('store_inventory:inbound');
      next.add('store_inventory:outbound');
      next.add('store_inventory:manage');
    } else if (
      cleanRoleId === 'store' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle' ||
      next.has('store_daily_stock:edit') ||
      next.has('store_transfers:create')
    ) {
      next.add('store_inventory:view');
      next.add('store_inventory:inbound');
      next.add('store_inventory:outbound');
      next.add('store_inventory:manage');
    } else if (
      cleanRoleId === 'accounting' ||
      cleanRoleId === 'viewer' ||
      next.has('store_daily_stock:view') ||
      next.has('store_transfers:view')
    ) {
      next.add('store_inventory:view');
    }
  }

  // Roles saved before Cashvan module was introduced inherit sensible defaults cleanly
  const hasExplicitCashvanKeys = permissions.some((p) => p.startsWith('cashvan:'));
  if (!hasExplicitCashvanKeys) {
    if (
      cleanRoleId === 'admin' ||
      cleanRoleId === 'manager' ||
      cleanRoleId === 'supervisor' ||
      cleanRoleId === 'supervisor_preorder' ||
      cleanRoleId === 'supervisor_motorcycle'
    ) {
      next.add('cashvan:view');
      next.add('cashvan:load');
      next.add('cashvan:approve_stock');
      next.add('cashvan:sell');
      next.add('cashvan:promo_manage');
      next.add('cashvan:close_day');
      next.add('cashvan:approve_settlement');
    } else if (cleanRoleId === 'store') {
      next.add('cashvan:view');
      next.add('cashvan:approve_stock');
    } else if (cleanRoleId === 'accounting') {
      next.add('cashvan:view');
      next.add('cashvan:approve_settlement');
    } else if (
      cleanRoleId === 'sales' ||
      cleanRoleId === 'sales_preorder' ||
      cleanRoleId === 'sales_motorcycle' ||
      cleanRoleId === 'driver' ||
      next.has('orders:create')
    ) {
      next.add('cashvan:view');
      next.add('cashvan:load');
      next.add('cashvan:sell');
      next.add('cashvan:close_day');
    } else if (cleanRoleId === 'viewer') {
      next.add('cashvan:view');
    }
  }

  return ALL_PERMISSION_KEYS.filter((k) => next.has(k));
}

/**
 * Merges roles loaded from Google Sheets with built-in defaults.
 * Enforces hard security guardrail: the 'admin' role always exists and retains full access.
 */
export function mergeRolesWithDefaults(sheetRoles?: RoleDefinition[] | null): RoleDefinition[] {
  const defaultMap = new Map<string, RoleDefinition>();
  DEFAULT_ROLES.forEach((r) => defaultMap.set(r.id, r));

  const mergedMap = new Map<string, RoleDefinition>();
  // Start with defaults in canonical order
  for (const def of DEFAULT_ROLES) {
    mergedMap.set(def.id, {
      ...def,
      permissions: [...def.permissions],
      scopes: { ...def.scopes },
    });
  }

  if (Array.isArray(sheetRoles)) {
    for (const incoming of sheetRoles) {
      if (!incoming || !incoming.id) continue;
      const cleanId = String(incoming.id).trim();
      if (!cleanId) continue;

      const builtIn = defaultMap.get(cleanId);
      if (cleanId === 'admin') {
        // Admin role guardrail: always keeps all permissions, all scopes, and system lock
        mergedMap.set('admin', {
          ...defaultMap.get('admin')!,
          name: incoming.name?.trim() || defaultMap.get('admin')!.name,
          description: incoming.description?.trim() || defaultMap.get('admin')!.description,
          isSystem: true,
          permissions: [...ALL_PERMISSION_KEYS],
          scopes: { sales: 'all', expenses: 'all' },
          updatedAt: incoming.updatedAt,
          sheetsRowIndex: incoming.sheetsRowIndex,
        });
        continue;
      }

      const sanitizedPerms = sanitizePermissionsList(incoming.permissions);
      const migratedPerms = migrateLegacyRolePermissions(sanitizedPerms, incoming.updatedAt, cleanId);

      mergedMap.set(cleanId, {
        id: cleanId,
        name: incoming.name?.trim() || builtIn?.name || cleanId,
        description: incoming.description?.trim() || builtIn?.description || '',
        color: sanitizeRoleColor(incoming.color, builtIn?.color || 'slate'),
        // Legacy 'sales' role from existing Sheets stays editable/deletable once users move to Pre-Order / Motocycle
        isSystem: builtIn ? true : cleanId === 'sales' ? false : Boolean(incoming.isSystem),
        baseTeam: sanitizeTeamGroup(incoming.baseTeam, builtIn?.baseTeam || 'general'),
        permissions: migratedPerms,
        scopes: sanitizeScopesMap(incoming.scopes, builtIn?.scopes || { sales: 'own', expenses: 'own' }),
        updatedAt: incoming.updatedAt,
        sheetsRowIndex: incoming.sheetsRowIndex,
      });
    }
  }

  return Array.from(mergedMap.values());
}

export function resolveRoleDefinition(
  roleId: string | undefined | null,
  roles?: RoleDefinition[]
): RoleDefinition {
  const list = roles && roles.length > 0 ? roles : activeRolesRegistry;
  const cleanId = String(roleId || '').trim();
  const exact = list.find((r) => r.id === cleanId);
  if (exact) return exact;
  const lowerMatch = list.find((r) => r.id.toLowerCase() === cleanId.toLowerCase());
  if (lowerMatch) return lowerMatch;
  // Backward-compatibility: legacy 'sales' accounts fall back to sales_preorder if old 'sales' role is removed
  if (cleanId.toLowerCase() === 'sales') {
    const preOrderFallback = list.find((r) => r.id === 'sales_preorder');
    if (preOrderFallback) return preOrderFallback;
  }
  // Safe default-deny fallback to viewer
  return list.find((r) => r.id === 'viewer') || DEFAULT_ROLES[DEFAULT_ROLES.length - 1];
}

export interface EffectiveAccess {
  roleDef: RoleDefinition;
  secondaryRoleDefs: RoleDefinition[];
  permissions: Set<PermissionKey>;
  scopes: Record<DataScopeKey, DataScope>;
  teamGroup: TeamGroup;
  overrideSummary: {
    grantCount: number;
    revokeCount: number;
    scopeOverrideCount: number;
    warehouseOverrideCount: number;
    totalOverrides: number;
  };
}

const SCOPE_RANK: Record<DataScope, number> = {
  own: 1,
  team: 2,
  all: 3,
};

function pickBroaderScope(a: DataScope, b: DataScope): DataScope {
  return SCOPE_RANK[b] > SCOPE_RANK[a] ? b : a;
}

export function sanitizeSecondaryRoles(
  raw: unknown,
  primaryRoleId?: string | null
): StaffRole[] {
  const primaryLower = String(primaryRoleId || '').trim().toLowerCase();
  const list: string[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const clean = String(item || '').trim();
      if (clean) list.push(clean);
    }
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              const clean = String(item || '').trim();
              if (clean) list.push(clean);
            }
          }
        } catch {
          // fallback to comma split below
        }
      }
      if (list.length === 0) {
        trimmed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => list.push(s));
      }
    }
  }

  const seen = new Set<string>();
  const result: StaffRole[] = [];
  for (const roleId of list) {
    const lower = roleId.toLowerCase();
    if (!lower || lower === primaryLower || seen.has(lower)) continue;
    seen.add(lower);
    result.push(roleId);
  }
  return result;
}

export function serializeSecondaryRoles(
  roles: StaffRole[] | undefined | null,
  primaryRoleId?: string | null
): string {
  const cleaned = sanitizeSecondaryRoles(roles, primaryRoleId);
  return cleaned.length > 0 ? JSON.stringify(cleaned) : '';
}

export function getUserAllRoles(
  userOrRole?: Pick<StaffUser, 'role' | 'secondaryRoles'> | string | null
): StaffRole[] {
  if (!userOrRole) return [];
  if (typeof userOrRole === 'string') {
    const clean = userOrRole.trim();
    return clean ? [clean] : [];
  }
  const primary = String(userOrRole.role || '').trim();
  const secondary = sanitizeSecondaryRoles(userOrRole.secondaryRoles, primary);
  return primary ? [primary, ...secondary] : secondary;
}

export function computeEffectiveAccess(
  user: StaffUser | null | undefined,
  roles?: RoleDefinition[]
): EffectiveAccess {
  const roleDef = resolveRoleDefinition(user?.role, roles);
  const secondaryIds = sanitizeSecondaryRoles(user?.secondaryRoles, roleDef.id);
  const secondaryRoleDefs: RoleDefinition[] = [];
  const seenRoleIds = new Set<string>([roleDef.id.toLowerCase()]);
  for (const secId of secondaryIds) {
    const def = resolveRoleDefinition(secId, roles);
    const key = def.id.toLowerCase();
    if (!seenRoleIds.has(key)) {
      seenRoleIds.add(key);
      secondaryRoleDefs.push(def);
    }
  }

  // Admin role (primary or secondary) always retains full privileges (anti-lockout guardrail)
  if (roleDef.id === 'admin' || secondaryRoleDefs.some((d) => d.id === 'admin')) {
    return {
      roleDef,
      secondaryRoleDefs,
      permissions: new Set<PermissionKey>(ALL_PERMISSION_KEYS),
      scopes: { sales: 'all', expenses: 'all' },
      teamGroup: sanitizeTeamGroup(user?.teamGroup, roleDef.baseTeam),
      overrideSummary: {
        grantCount: 0,
        revokeCount: 0,
        scopeOverrideCount: 0,
        warehouseOverrideCount: 0,
        totalOverrides: 0,
      },
    };
  }

  // Union base permissions and take the broadest data scope across primary + secondary roles
  const combinedBasePerms = new Set<PermissionKey>(roleDef.permissions);
  let combinedSalesScope: DataScope = roleDef.scopes.sales;
  let combinedExpensesScope: DataScope = roleDef.scopes.expenses;

  for (const secDef of secondaryRoleDefs) {
    for (const p of secDef.permissions) {
      combinedBasePerms.add(p);
    }
    combinedSalesScope = pickBroaderScope(combinedSalesScope, secDef.scopes.sales);
    combinedExpensesScope = pickBroaderScope(combinedExpensesScope, secDef.scopes.expenses);
  }

  const combinedBaseRoleDef: RoleDefinition = {
    ...roleDef,
    permissions: ALL_PERMISSION_KEYS.filter((k) => combinedBasePerms.has(k)),
    scopes: {
      sales: combinedSalesScope,
      expenses: combinedExpensesScope,
    },
  };

  const effective = new Set<PermissionKey>(combinedBasePerms);
  const overrides = normalizeUserOverridesAgainstRole(
    user?.permissionOverrides,
    combinedBaseRoleDef
  );

  const grant = overrides?.grant || [];
  const revoke = overrides?.revoke || [];

  for (const p of grant) effective.add(p);
  for (const p of revoke) effective.delete(p);

  const scopes: Record<DataScopeKey, DataScope> = {
    sales: overrides?.scopes?.sales ?? combinedSalesScope,
    expenses: overrides?.scopes?.expenses ?? combinedExpensesScope,
  };

  const scopeOverrideCount =
    (overrides?.scopes?.sales ? 1 : 0) + (overrides?.scopes?.expenses ? 1 : 0);
  const warehouseOverrideCount = (overrides?.allowedWarehouseIds?.length || 0) > 0 ? 1 : 0;

  return {
    roleDef,
    secondaryRoleDefs,
    permissions: effective,
    scopes,
    teamGroup: sanitizeTeamGroup(user?.teamGroup, roleDef.baseTeam),
    overrideSummary: {
      grantCount: grant.length,
      revokeCount: revoke.length,
      scopeOverrideCount,
      warehouseOverrideCount,
      totalOverrides: grant.length + revoke.length + scopeOverrideCount + warehouseOverrideCount,
    },
  };
}

export function hasPermission(
  user: StaffUser | null | undefined,
  permission: PermissionKey,
  roles?: RoleDefinition[]
): boolean {
  if (!user) return false;
  const access = computeEffectiveAccess(user, roles);
  return access.permissions.has(permission);
}

export function hasAnyPermission(
  user: StaffUser | null | undefined,
  permissions: PermissionKey[],
  roles?: RoleDefinition[]
): boolean {
  if (!user) return false;
  const access = computeEffectiveAccess(user, roles);
  return permissions.some((p) => access.permissions.has(p));
}

export function getDataScope(
  user: StaffUser | null | undefined,
  scopeKey: DataScopeKey,
  roles?: RoleDefinition[]
): DataScope {
  if (!user) return 'own';
  return computeEffectiveAccess(user, roles).scopes[scopeKey];
}

export function isMotorcycleSalesRole(roleId?: string | null): boolean {
  const clean = String(roleId || '').trim().toLowerCase();
  return clean === 'sales_motorcycle' || clean === 'supervisor_motorcycle';
}

export function isPreorderSalesRole(roleId?: string | null): boolean {
  const clean = String(roleId || '').trim().toLowerCase();
  return clean === 'sales_preorder' || clean === 'supervisor_preorder' || clean === 'sales';
}

export function isTeamSupervisorRole(roleId?: string | null): boolean {
  const clean = String(roleId || '').trim().toLowerCase();
  return clean === 'supervisor_preorder' || clean === 'supervisor_motorcycle';
}

export function getUserSalesDivision(
  userOrRole?: Pick<StaffUser, 'role' | 'secondaryRoles'> | string | null
): SalesDivision | null {
  const roleId = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  if (isMotorcycleSalesRole(roleId)) return 'motorcycle';
  if (isPreorderSalesRole(roleId)) return 'preorder';
  if (typeof userOrRole !== 'string' && userOrRole?.secondaryRoles?.length) {
    for (const sec of userOrRole.secondaryRoles) {
      if (isMotorcycleSalesRole(sec)) return 'motorcycle';
      if (isPreorderSalesRole(sec)) return 'preorder';
    }
  }
  return null;
}

export function getUserSalesDivisions(
  userOrRole?: Pick<StaffUser, 'role' | 'secondaryRoles'> | string | null
): SalesDivision[] {
  const allRoles = getUserAllRoles(userOrRole);
  const divisions: SalesDivision[] = [];
  for (const r of allRoles) {
    if (isMotorcycleSalesRole(r) && !divisions.includes('motorcycle')) {
      divisions.push('motorcycle');
    } else if (isPreorderSalesRole(r) && !divisions.includes('preorder')) {
      divisions.push('preorder');
    }
  }
  return divisions;
}

export function userHasSalesDivision(
  userOrRole: Pick<StaffUser, 'role' | 'secondaryRoles'> | string | null | undefined,
  division: SalesDivision
): boolean {
  return getUserSalesDivisions(userOrRole).includes(division);
}

export function isDualSalesDivisionUser(
  user?: Pick<StaffUser, 'role' | 'secondaryRoles'> | null
): boolean {
  if (!user) return false;
  const divisions = getUserSalesDivisions(user);
  return divisions.includes('preorder') && divisions.includes('motorcycle');
}

export function getSalesDivisionLabel(division: SalesDivision | null): string {
  if (division === 'preorder') return 'Pre-Order';
  if (division === 'motorcycle') return 'Motocycle';
  return '';
}

export function getUserSalesDivisionsLabel(
  userOrRole?: Pick<StaffUser, 'role' | 'secondaryRoles'> | string | null
): string {
  const divisions = getUserSalesDivisions(userOrRole);
  if (divisions.length === 0) return '';
  if (divisions.length === 2) return 'Pre-Order / Motocycle';
  return getSalesDivisionLabel(divisions[0]);
}

/**
 * Returns the effective data scope a user holds for a SPECIFIC sales division ('preorder' | 'motorcycle').
 * Example: a user with primary 'supervisor_motorcycle' + secondary 'sales_preorder' gets:
 *   - 'team' for 'motorcycle' (manages the full Motocycle team)
 *   - 'own'  for 'preorder'   (sees/creates their own Pre-Order orders without seeing other Pre-Order reps' orders)
 */
export function getSalesDivisionScope(
  user: StaffUser | null | undefined,
  division: SalesDivision,
  scopeKey: DataScopeKey = 'sales',
  roles?: RoleDefinition[]
): DataScope | null {
  if (!user) return null;
  const overallScope = getDataScope(user, scopeKey, roles);
  if (overallScope === 'all') return 'all';

  const allRoles = getUserAllRoles(user);
  let matchedScope: DataScope | null = null;

  for (const roleId of allRoles) {
    const roleDiv: SalesDivision | null = isMotorcycleSalesRole(roleId)
      ? 'motorcycle'
      : isPreorderSalesRole(roleId)
        ? 'preorder'
        : null;
    if (roleDiv !== division) continue;
    const def = resolveRoleDefinition(roleId, roles);
    const roleScope = def.scopes[scopeKey];
    matchedScope = matchedScope ? pickBroaderScope(matchedScope, roleScope) : roleScope;
  }

  if (matchedScope && user.permissionOverrides?.scopes?.[scopeKey]) {
    matchedScope = pickBroaderScope(matchedScope, user.permissionOverrides.scopes[scopeKey]!);
  }

  return matchedScope;
}

function normalizeIdentityText(value?: string | null): string {
  return String(value || '').trim().toLowerCase();
}

export function matchesStaffRecordIdentity(
  user: Pick<StaffUser, 'id' | 'name' | 'email'> | null | undefined,
  record: { id?: string | null; name?: string | null; email?: string | null }
): boolean {
  if (!user) return false;
  const uId = normalizeIdentityText(user.id);
  const uName = normalizeIdentityText(user.name);
  const uEmail = normalizeIdentityText(user.email);
  const rId = normalizeIdentityText(record.id);
  const rName = normalizeIdentityText(record.name);
  const rEmail = normalizeIdentityText(record.email);

  if (uId && rId && uId === rId) return true;
  if (uName && rName && uName === rName) return true;
  if (uEmail && rEmail && uEmail === rEmail) return true;
  if (uEmail && rName && uEmail === rName) return true;
  return false;
}

export function getScopedTeamMembers(
  currentUser: StaffUser | null | undefined,
  staffList?: StaffUser[],
  scopeKey: DataScopeKey = 'sales',
  roles?: RoleDefinition[]
): StaffUser[] {
  const allStaff = staffList && staffList.length > 0 ? staffList : activeStaffRegistry;
  if (!currentUser) return [];
  const scope = getDataScope(currentUser, scopeKey, roles);
  if (scope === 'all') return allStaff;
  if (scope === 'own') {
    const selfInList = allStaff.find((u) => u.id === currentUser.id);
    return selfInList ? [selfInList] : [currentUser];
  }

  // Determine which sales division(s) currentUser actually supervises at 'team' level
  const managedDivisions: SalesDivision[] = [];
  for (const div of ['preorder', 'motorcycle'] as SalesDivision[]) {
    const divScope = getSalesDivisionScope(currentUser, div, scopeKey, roles);
    if (divScope === 'team' || divScope === 'all') {
      managedDivisions.push(div);
    }
  }
  const fallbackDivisions =
    managedDivisions.length > 0 ? managedDivisions : getUserSalesDivisions(currentUser);

  const myTeam = computeEffectiveAccess(currentUser, roles).teamGroup;
  const matched = allStaff.filter((u) => {
    if (u.id === currentUser.id) return true;
    if (fallbackDivisions.length > 0) {
      const memberDivisions = getUserSalesDivisions(u);
      return memberDivisions.some((div) => fallbackDivisions.includes(div));
    }
    return computeEffectiveAccess(u, roles).teamGroup === myTeam;
  });

  if (!matched.some((u) => u.id === currentUser.id)) {
    matched.unshift(currentUser);
  }
  return matched;
}

export function isOwnerInUserScope(
  currentUser: StaffUser | null | undefined,
  scopeKey: DataScopeKey,
  owner: { id?: string | null; name?: string | null; email?: string | null },
  staffList?: StaffUser[],
  roles?: RoleDefinition[]
): boolean {
  if (!currentUser) return false;
  const scope = getDataScope(currentUser, scopeKey, roles);
  if (scope === 'all') return true;
  if (matchesStaffRecordIdentity(currentUser, owner)) return true;
  if (scope === 'own') return false;

  const members = getScopedTeamMembers(currentUser, staffList, scopeKey, roles);
  return members.some((member) => matchesStaffRecordIdentity(member, owner));
}

export function isOrderInUserSalesScope(
  currentUser: StaffUser | null | undefined,
  order: {
    id?: string | null;
    orderNumber?: string | null;
    salespersonId?: string | null;
    salespersonName?: string | null;
    salespersonEmail?: string | null;
  },
  staffList?: StaffUser[],
  roles?: RoleDefinition[]
): boolean {
  if (!currentUser) return false;
  const overallScope = getDataScope(currentUser, 'sales', roles);
  if (overallScope === 'all') return true;

  const owner = {
    id: order.salespersonId,
    name: order.salespersonName,
    email: order.salespersonEmail,
  };

  const userDivisions = getUserSalesDivisions(currentUser);
  if (userDivisions.length === 0) {
    return isOwnerInUserScope(currentUser, 'sales', owner, staffList, roles);
  }

  const orderNumberUpper = String(order.orderNumber || '').trim().toUpperCase();
  const isMcOrder =
    orderNumberUpper.startsWith('MC-') || String(order.id || '').startsWith('online-');
  const orderDivision: SalesDivision = isMcOrder ? 'motorcycle' : 'preorder';

  const divScope = getSalesDivisionScope(currentUser, orderDivision, 'sales', roles);
  if (!divScope) return false;
  if (divScope === 'all') return true;
  if (matchesStaffRecordIdentity(currentUser, owner)) return true;
  if (divScope === 'own') return false;

  // divScope === 'team': owner must belong to `orderDivision` (via primary OR secondary role)
  const allStaff = staffList && staffList.length > 0 ? staffList : activeStaffRegistry;
  return allStaff.some(
    (member) =>
      userHasSalesDivision(member, orderDivision) &&
      matchesStaffRecordIdentity(member, owner)
  );
}

export function isUserInTeam(
  user: StaffUser | null | undefined,
  team: TeamGroup,
  roles?: RoleDefinition[]
): boolean {
  if (!user) return false;
  return computeEffectiveAccess(user, roles).teamGroup === team;
}

const ROLE_ENGLISH_SUFFIX_REGEX =
  /\s*\(\s*(?:Admin|Manager|Supervisor|Sales|Delivery|Driver|Online Admin|Store|Accounting|Viewer|Logistics)\s*\)\s*$/i;

export function formatRoleShortName(name: string | undefined | null): string {
  const raw = String(name || '').trim();
  if (!raw) return '';
  return raw.replace(ROLE_ENGLISH_SUFFIX_REGEX, '').trim() || raw;
}

export function getRoleDisplayName(
  roleId: string | undefined | null,
  roles?: RoleDefinition[]
): string {
  const def = resolveRoleDefinition(roleId, roles);
  return def.name;
}

export function getRoleShortDisplayName(
  roleId: string | undefined | null,
  roles?: RoleDefinition[]
): string {
  const name = getRoleDisplayName(roleId, roles);
  return formatRoleShortName(name);
}

// Map every App navigation tab to its required permission key
export type AppNavTabId =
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

export const TAB_REQUIRED_PERMISSION: Record<AppNavTabId, PermissionKey> = {
  dashboard: 'dashboard:view',
  orders: 'orders:view',
  sales_billing: 'sales_billing:view',
  customer_receivables: 'customer_receivables:view',
  new_order: 'orders:create',
  customers: 'customers:view',
  customer_map: 'customers:view',
  checkin: 'checkin:view',
  sales_mileage: 'expenses:view',
  expenses: 'expenses:view',
  logistics_dashboard: 'logistics_dashboard:view',
  logistics: 'logistics:view',
  logistics_sales: 'logistics:view',
  logistics_online: 'logistics:view',
  online_delivery: 'online_delivery:view',
  online_customer_cases: 'online_customer_cases:view',
  driver_jobs: 'driver_jobs:view',
  driver_map: 'driver_map:view',
  driver_summary: 'driver_summary:view',
  driver_expenses: 'driver_expenses:view',
  store_inventory: 'store_inventory:view',
  store_daily_stock: 'store_daily_stock:view',
  store_warehouse_sales: 'store_warehouse_sales:view',
  store_paper_purchase: 'store_paper_purchase:view',
  store_transfers: 'store_transfers:view',
  cashvan: 'cashvan:view',
  cashvan_promotions: 'cashvan:promo_manage',
  fleet_vehicles: 'fleet_vehicles:view',
  deposits: 'deposits:view',
  hired_vehicles: 'hired_vehicles:view',
  partner_trip_fees: 'partner_trip_fees:view',
  company_trip_fees: 'company_trip_fees:view',
  hired_transfer_slips: 'hired_transfer_slips:view',
  maintenance: 'maintenance:view',
  chat_lounge: 'chat_lounge:view',
  location_tracking: 'location_tracking:view',
  export: 'export:run',
  routes: 'routes:manage',
  users: 'users:manage',
  warehouses: 'warehouses:manage',
  audit_log: 'audit_log:view',
  settings: 'settings:manage',
};

const SUPERVISOR_OR_ABOVE_ROLE_IDS = new Set([
  'admin',
  'manager',
  'supervisor',
  'supervisor_preorder',
  'supervisor_motorcycle',
]);

/**
 * Checks whether a user or role is at Supervisor level or above (หัวหน้างานขึ้นไป)
 * and therefore eligible for multi-warehouse visibility & operation permissions.
 */
export function isSupervisorOrAbove(
  userOrRole: StaffUser | RoleDefinition | string | null | undefined,
  roles?: RoleDefinition[]
): boolean {
  if (!userOrRole) return false;
  if (typeof userOrRole === 'string') {
    const clean = userOrRole.trim().toLowerCase();
    if (SUPERVISOR_OR_ABOVE_ROLE_IDS.has(clean)) return true;
    const def = resolveRoleDefinition(clean, roles);
    return (
      def.baseTeam === 'management' ||
      def.permissions.includes('warehouses:switch_all') ||
      def.permissions.includes('warehouses:manage') ||
      def.permissions.includes('users:manage')
    );
  }
  if ('permissions' in userOrRole && 'baseTeam' in userOrRole) {
    const clean = String(userOrRole.id || '').trim().toLowerCase();
    if (SUPERVISOR_OR_ABOVE_ROLE_IDS.has(clean)) return true;
    return (
      userOrRole.baseTeam === 'management' ||
      userOrRole.permissions.includes('warehouses:switch_all') ||
      userOrRole.permissions.includes('warehouses:manage') ||
      userOrRole.permissions.includes('users:manage')
    );
  }
  const allRoleIds = getUserAllRoles(userOrRole);
  for (const rId of allRoleIds) {
    if (SUPERVISOR_OR_ABOVE_ROLE_IDS.has(rId.toLowerCase())) return true;
    const def = resolveRoleDefinition(rId, roles);
    if (def.baseTeam === 'management') return true;
  }
  const access = computeEffectiveAccess(userOrRole, roles);
  return (
    access.permissions.has('warehouses:switch_all') ||
    access.permissions.has('warehouses:manage') ||
    access.permissions.has('users:manage')
  );
}

export function canSwitchAllWarehouses(
  user: StaffUser | null | undefined,
  roles?: RoleDefinition[]
): boolean {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'manager') return true;
  return hasPermission(user, 'warehouses:switch_all', roles);
}

export interface UserWarehouseAccessInfo {
  mode: 'all' | 'multi' | 'single';
  canSwitchAll: boolean;
  canSwitchMultiple: boolean;
  /** null = unrestricted all warehouses; string[] = exact allowed warehouse IDs (always includes primary warehouse) */
  allowedIds: string[] | null;
  primaryWarehouseId: string;
}

/**
 * Resolves which warehouses a user is allowed to view and operate on.
 * - Admin / Manager / users with `warehouses:switch_all`: unrestricted ('all', allowedIds: null)
 * - Supervisor-or-above users with `permissionOverrides.allowedWarehouseIds`: subset ('multi', allowedIds: [...])
 * - All other users: locked to their primary assigned warehouse ('single', allowedIds: [primaryWarehouseId])
 */
export function getUserWarehouseAccess(
  user: StaffUser | null | undefined,
  roles?: RoleDefinition[],
  validWarehouseIds?: string[]
): UserWarehouseAccessInfo {
  const primaryWarehouseId = String(user?.warehouseId || '').trim() || 'WH-MAIN';
  if (!user) {
    return {
      mode: 'single',
      canSwitchAll: false,
      canSwitchMultiple: false,
      allowedIds: [primaryWarehouseId],
      primaryWarehouseId,
    };
  }

  if (canSwitchAllWarehouses(user, roles)) {
    return {
      mode: 'all',
      canSwitchAll: true,
      canSwitchMultiple: true,
      allowedIds: null,
      primaryWarehouseId,
    };
  }

  if (isSupervisorOrAbove(user, roles)) {
    const rawExtra = sanitizeAllowedWarehouseIds(user.permissionOverrides?.allowedWarehouseIds);
    const validSet =
      validWarehouseIds && validWarehouseIds.length > 0
        ? new Set(validWarehouseIds.map((id) => String(id).trim()))
        : null;
    const merged: string[] = [primaryWarehouseId];
    for (const id of rawExtra) {
      if (id === primaryWarehouseId) continue;
      if (validSet && !validSet.has(id)) continue;
      if (!merged.includes(id)) merged.push(id);
    }
    if (merged.length > 1) {
      return {
        mode: 'multi',
        canSwitchAll: false,
        canSwitchMultiple: true,
        allowedIds: merged,
        primaryWarehouseId,
      };
    }
  }

  return {
    mode: 'single',
    canSwitchAll: false,
    canSwitchMultiple: false,
    allowedIds: [primaryWarehouseId],
    primaryWarehouseId,
  };
}

const LANDING_TAB_PRIORITY: AppNavTabId[] = [
  'dashboard',
  'logistics_dashboard',
  'online_delivery',
  'online_customer_cases',
  'driver_jobs',
  'driver_map',
  'driver_summary',
  'driver_expenses',
  'store_inventory',
  'store_daily_stock',
  'store_warehouse_sales',
  'store_paper_purchase',
  'store_transfers',
  'cashvan',
  'orders',
  'sales_billing',
  'customer_receivables',
  'logistics_sales',
  'logistics_online',
  'logistics',
  'customers',
  'checkin',
  'sales_mileage',
  'expenses',
  'deposits',
  'hired_vehicles',
  'partner_trip_fees',
  'company_trip_fees',
  'hired_transfer_slips',
  'fleet_vehicles',
  'maintenance',
  'chat_lounge',
  'export',
  'routes',
  'cashvan_promotions',
  'users',
  'audit_log',
  'settings',
];

export function canAccessTab(
  user: StaffUser | null | undefined,
  tab: AppNavTabId,
  roles?: RoleDefinition[]
): boolean {
  const required = TAB_REQUIRED_PERMISSION[tab];
  if (!required) return false;
  return hasPermission(user, required, roles);
}

export function getDefaultLandingTab(
  user: StaffUser | null | undefined,
  roles?: RoleDefinition[]
): AppNavTabId {
  if (!user) return 'dashboard';
  const access = computeEffectiveAccess(user, roles);

  // Dedicated driver role always lands straight on their own mobile job list
  if (access.roleDef.id === 'driver' && access.permissions.has('driver_jobs:view')) {
    return 'driver_jobs';
  }

  // Dedicated store role always lands straight on daily stock count
  if (access.roleDef.id === 'store' && access.permissions.has('store_daily_stock:view')) {
    return 'store_daily_stock';
  }

  // Respect natural home tab by team when permitted
  if (access.teamGroup === 'online') {
    if (access.permissions.has('online_delivery:view')) return 'online_delivery';
    if (access.permissions.has('online_customer_cases:view')) return 'online_customer_cases';
  }
  if (access.teamGroup === 'store' && access.permissions.has('store_daily_stock:view')) {
    return 'store_daily_stock';
  }
  if (
    access.teamGroup === 'delivery' &&
    !access.permissions.has('dashboard:view') &&
    access.permissions.has('logistics_dashboard:view')
  ) {
    return 'logistics_dashboard';
  }
  if (
    access.teamGroup === 'delivery' &&
    !access.permissions.has('dashboard:view') &&
    !access.permissions.has('logistics_dashboard:view') &&
    access.permissions.has('driver_jobs:view')
  ) {
    return 'driver_jobs';
  }

  for (const tab of LANDING_TAB_PRIORITY) {
    if (access.permissions.has(TAB_REQUIRED_PERMISSION[tab])) {
      return tab;
    }
  }
  return 'online_delivery';
}

/**
 * Counts how many active staff accounts hold `users:manage` permission.
 * Used as an anti-lockout guardrail when editing users or roles.
 */
export function countActiveUserManagers(
  staffList: StaffUser[],
  roles: RoleDefinition[]
): number {
  return staffList.filter(
    (u) => (u.status || 'active') === 'active' && hasPermission(u, 'users:manage', roles)
  ).length;
}
