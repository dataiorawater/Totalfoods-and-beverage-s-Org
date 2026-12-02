import { Customer } from '../types';
import { normalizeThaiPhone } from './phoneUtils';

export const normalizeCustomerNameKey = (name?: string | null): string =>
  String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export const normalizeCustomerPhoneKey = (phone?: string | null): string => {
  const normalized = normalizeThaiPhone(phone);
  const digits = normalized.replace(/\D/g, '');
  // Ignore blank or placeholder values that are too short to be a real phone number
  return digits.length >= 8 ? digits : '';
};

export const isSyntheticRowId = (id?: string | null): boolean =>
  /^row-\d+$/i.test(String(id ?? '').trim());

export interface CustomerDuplicateCheckResult {
  exactMatches: Customer[];
  nameOnlyMatches: Customer[];
  phoneOnlyMatches: Customer[];
  hasExactDuplicate: boolean;
  hasPartialDuplicate: boolean;
}

export const findCustomerDuplicates = (
  customers: Customer[],
  input: {
    id?: string | null;
    name: string;
    phone: string;
  }
): CustomerDuplicateCheckResult => {
  const excludeId = String(input.id ?? '').trim();
  const targetNameKey = normalizeCustomerNameKey(input.name);
  const targetPhoneKey = normalizeCustomerPhoneKey(input.phone);

  if (!targetNameKey && !targetPhoneKey) {
    return {
      exactMatches: [],
      nameOnlyMatches: [],
      phoneOnlyMatches: [],
      hasExactDuplicate: false,
      hasPartialDuplicate: false,
    };
  }

  const exactMatches: Customer[] = [];
  const nameOnlyMatches: Customer[] = [];
  const phoneOnlyMatches: Customer[] = [];

  for (const c of customers) {
    const cid = String(c.id ?? '').trim();
    if (excludeId && cid && cid === excludeId) continue;

    const cNameKey = normalizeCustomerNameKey(c.name);
    const cPhoneKey = normalizeCustomerPhoneKey(c.phone);

    const isNameMatch = Boolean(targetNameKey && cNameKey && cNameKey === targetNameKey);
    const isPhoneMatch = Boolean(targetPhoneKey && cPhoneKey && cPhoneKey === targetPhoneKey);

    if (isNameMatch && isPhoneMatch) {
      exactMatches.push(c);
    } else if (isNameMatch) {
      nameOnlyMatches.push(c);
    } else if (isPhoneMatch) {
      phoneOnlyMatches.push(c);
    }
  }

  return {
    exactMatches,
    nameOnlyMatches,
    phoneOnlyMatches,
    hasExactDuplicate: exactMatches.length > 0,
    hasPartialDuplicate: nameOnlyMatches.length > 0 || phoneOnlyMatches.length > 0,
  };
};
