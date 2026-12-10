import { StaffRole } from '../types';
import { getRoleDisplayName, getRoleShortDisplayName } from '../services/permissions';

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

export const ROLE_FULL_LABELS: Record<string, string> = {
  admin: 'ผู้ดูแลระบบสูงสุด (Admin)',
  manager: 'ผู้จัดการฝ่ายขาย (Manager)',
  supervisor: 'หัวหน้างาน (Supervisor)',
  supervisor_preorder: 'หัวหน้างาน ( Pre-Order )',
  supervisor_motorcycle: 'หัวหน้างาน ( Motocycle )',
  sales_preorder: 'พนักงานขาย ( Pre-Order )',
  sales_motorcycle: 'พนักงานขาย ( Motocycle )',
  sales: 'พนักงานขาย (Sales)',
  delivery: 'ทีมจัดส่ง (Logistics)',
  driver: 'พนักงานขับรถ (Driver)',
  online_admin: 'แอดมินงานออนไลน์ (Online Admin)',
  store: 'สโตร์ (Store)',
  accounting: 'ฝ่ายบัญชี / การเงิน (Accounting)',
  viewer: 'ผู้ตรวจสอบ (Viewer)',
};

export function getRoleShortLabel(role: StaffRole): string {
  return getRoleShortDisplayName(role) || ROLE_SHORT_LABELS[role] || role;
}

export function getRoleFullLabel(role: StaffRole): string {
  return getRoleDisplayName(role) || ROLE_FULL_LABELS[role] || role;
}
