import { StaffRole } from '../types';
import { getRoleDisplayName, getRoleShortDisplayName } from '../services/permissions';

export const ROLE_SHORT_LABELS: Record<string, string> = {
  admin: 'Admin สูงสุด',
  manager: 'ผู้จัดการฝ่าย',
  sales: 'พนักงานขาย',
  delivery: 'ทีมจัดส่ง',
  online_admin: 'แอดมินงานออนไลน์',
  accounting: 'ฝ่ายบัญชี',
  viewer: 'ผู้ตรวจสอบ',
};

export const ROLE_FULL_LABELS: Record<string, string> = {
  admin: 'ผู้ดูแลระบบสูงสุด (Admin)',
  manager: 'ผู้จัดการฝ่ายขาย (Manager)',
  sales: 'พนักงานขาย (Sales)',
  delivery: 'ทีมจัดส่ง (Logistics)',
  online_admin: 'แอดมินงานออนไลน์ (Online Admin)',
  accounting: 'ฝ่ายบัญชี / การเงิน (Accounting)',
  viewer: 'ผู้ตรวจสอบ (Viewer)',
};

export function getRoleShortLabel(role: StaffRole): string {
  return getRoleShortDisplayName(role) || ROLE_SHORT_LABELS[role] || role;
}

export function getRoleFullLabel(role: StaffRole): string {
  return getRoleDisplayName(role) || ROLE_FULL_LABELS[role] || role;
}
