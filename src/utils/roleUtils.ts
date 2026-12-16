import { StaffRole } from '../types';
import { getRoleShortDisplayName } from '../services/permissions';

export const ROLE_SHORT_LABELS: Record<string, string> = {
  admin: 'Admin สูงสุด',
  manager: 'ผู้จัดการฝ่าย',
  supervisor: 'หัวหน้างาน',
  supervisor_preorder: 'หัวหน้างาน ( Pre-Order )',
  supervisor_motorcycle: 'หัวหน้างาน ( Motocycle )',
  sales_preorder: 'พนักงานขาย ( Pre-Order )',
  sales_motorcycle: 'พนักงานขาย ( Motocycle )',
  sales: 'พนักงานขาย',
  delivery: 'ทีมจัดส่ง',
  driver: 'พนักงานขับรถ',
  online_admin: 'แอดมินงานออนไลน์',
  store: 'สโตร์',
  accounting: 'ฝ่ายบัญชี',
  viewer: 'ผู้ตรวจสอบ',
};

export function getRoleShortLabel(role: StaffRole): string {
  return getRoleShortDisplayName(role) || ROLE_SHORT_LABELS[role] || role;
}
