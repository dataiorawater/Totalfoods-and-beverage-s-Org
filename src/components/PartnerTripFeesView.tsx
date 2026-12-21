import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Fuel,
  Loader2,
  MapPin,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Trash2,
  Truck,
  X,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
} from 'lucide-react';
import type {
  Customer,
  CustomerLogisticsMeta,
  DailyFuelPriceRecord,
  FleetVehicle,
  Order,
  PartnerTripCalculatedRow,
  PartnerTripEntryOverride,
  PartnerTripFeeConfig,
  PartnerTripIncentiveStep,
  PartnerTripMonthlyMeta,
  PartnerTripPackRateTier,
  PartnerTripPeriodMode,
  RoleDefinition,
  StaffUser,
} from '../types';
import { hasPermission } from '../services/permissions';
import {
  buildPartnerMonthlyMetaKey,
  DEFAULT_PARTNER_INCENTIVE_STEPS,
  DEFAULT_PARTNER_PACK_RATE_TIERS,
  DEFAULT_PARTNER_TRIP_FEE_CONFIG,
  deleteDailyFuelPriceRecord,
  deletePartnerTripEntryOverride,
  fetchTodayPttFuelPrice,
  loadLocalCustomerLogisticsMap,
  loadLocalPartnerMonthlyMeta,
  loadLocalPartnerTripFeeConfig,
  loadLocalPartnerTripOverrides,
  loadPartnerTripFeeBundle,
  persistPartnerTripFeeConfig,
  upsertCustomerLogisticsEntry,
  upsertDailyFuelPriceRecord,
  upsertPartnerMonthlyMeta,
  upsertPartnerTripEntryOverride,
} from '../services/partnerTripFeeService';
import { loadLocalDailyFuelPrices } from '../services/companyTripFeeService';
import {
  buildPartnerDriverDirectory,
  calculatePartnerTripLedger,
  extractLocationAreaFromAddress,
  formatDateShortSlash,
  formatNumber2,
  formatNumber3,
  resolveFuelPriceForDate,
  resolvePartnerWaterTripFee,
  round2,
  round3,
} from '../utils/partnerTripFeeCalculator';
import {
  buildDateRowSpanMap,
  exportPartnerTripFeesToExcel,
  printPartnerTripFees,
} from '../utils/partnerTripFeeExport';

interface PartnerTripFeesViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  orders: Order[];
  customers: Customer[];
  onCustomerLogisticsUpdated?: (map: Record<string, CustomerLogisticsMeta>) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type ActiveSubTab = 'ledger' | 'settings';

interface RowFormState {
  mode: 'create' | 'edit';
  entryId: string;
  sourceType: 'order' | 'manual';
  hasExistingOverride: boolean;
  tripDate: string;
  selectedCustomerId: string;
  customerCode: string;
  customerName: string;
  billNumber: string;
  locationArea: string;
  vehiclePlate: string;
  qty350ml: string;
  qty600ml: string;
  qty1500ml: string;
  freebie600ml: string;
  dishSoapCartons: string;
  oneWayDistanceKm: string;
  roundTripDistanceOverride: string;
  waterTripFeeMode: 'auto' | 'custom';
  waterTripFeeCustom: string;
  dishSoapFeeOverride: string;
  specialAmount: string;
  isDayOff: boolean;
  dayOffReason: string;
  notes: string;
  saveToCustomerDirectory: boolean;
}

const DAY_OFF_QUICK_REASONS = [
  'ลาป่วย',
  'ลากิจ',
  'พักร้อน',
  'วันหยุดประจำสัปดาห์',
  'รถเข้าซ่อมบำรุง',
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentYearMonth(): string {
  return getTodayIso().slice(0, 7);
}

function shiftYearMonth(ym: string, deltaMonths: number): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  const baseYear = m ? Number(m[1]) : new Date().getFullYear();
  const baseMonth = m ? Number(m[2]) - 1 : new Date().getMonth();
  const next = new Date(baseYear, baseMonth + deltaMonths, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

function formatThaiMonthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const thaiMonths = [
    'มกราคม',
    'กุมภาพันธ์',
    'มีนาคม',
    'เมษายน',
    'พฤษภาคม',
    'มิถุนายน',
    'กรกฎาคม',
    'สิงหาคม',
    'กันยายน',
    'ตุลาคม',
    'พฤศจิกายน',
    'ธันวาคม',
  ];
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${thaiMonths[monthIdx]} ${Number(m[1]) + 543}`;
}

function parseNonNegNumber(raw: string, fallback = 0): number {
  const n = Number(String(raw ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseOptionalNonNeg(raw: string): number | null {
  const trimmed = String(raw ?? '').replace(/,/g, '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const PartnerTripFeesView: React.FC<PartnerTripFeesViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  staffList,
  orders,
  customers,
  onCustomerLogisticsUpdated,
  onShowToast,
}) => {
  const canEdit = useMemo(
    () => hasPermission(currentUser, 'partner_trip_fees:edit', roleList),
    [currentUser, roleList]
  );

  const [activeTab, setActiveTab] = useState<ActiveSubTab>('ledger');
  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(getCurrentYearMonth);
  const [periodMode, setPeriodMode] = useState<PartnerTripPeriodMode>(() => {
    const day = new Date().getDate();
    return day <= 15 ? 'first_half' : 'second_half';
  });
  const [selectedDriverKey, setSelectedDriverKey] = useState<string>('');

  // Persisted bundle state
  const [config, setConfig] = useState<PartnerTripFeeConfig>(() => loadLocalPartnerTripFeeConfig());
  const [draftConfig, setDraftConfig] = useState<PartnerTripFeeConfig>(() =>
    loadLocalPartnerTripFeeConfig()
  );
  const [fuelPrices, setFuelPrices] = useState<DailyFuelPriceRecord[]>(() =>
    loadLocalDailyFuelPrices()
  );
  const [overrides, setOverrides] = useState<PartnerTripEntryOverride[]>(() =>
    loadLocalPartnerTripOverrides()
  );
  const [monthlyMetas, setMonthlyMetas] = useState<PartnerTripMonthlyMeta[]>(() =>
    loadLocalPartnerMonthlyMeta()
  );
  const [customerLogistics, setCustomerLogistics] = useState<Record<string, CustomerLogisticsMeta>>(
    () => loadLocalCustomerLogisticsMap()
  );

  const [isLoadingBundle, setIsLoadingBundle] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isFetchingFuel, setIsFetchingFuel] = useState(false);
  const [isSavingRow, setIsSavingRow] = useState(false);

  // Inline special amount drafts keyed by entryId
  const [specialDrafts, setSpecialDrafts] = useState<Record<string, string>>({});
  // Monthly absence days local input
  const [absenceDraft, setAbsenceDraft] = useState<string>('0');

  // Manual fuel price entry form
  const [newFuelDate, setNewFuelDate] = useState<string>(getTodayIso);
  const [newFuelPrice, setNewFuelPrice] = useState<string>('');
  const [isSavingFuel, setIsSavingFuel] = useState(false);

  // Add/Edit Trip Modal
  const [rowModal, setRowModal] = useState<RowFormState | null>(null);
  const [customerSearchTerm, setCustomerSearchTerm] = useState<string>('');

  // In-app Confirm Dialog (never window.confirm)
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', title: string, message?: string) => {
      onShowToast?.(type, title, message);
    },
    [onShowToast]
  );

  const refreshBundle = useCallback(
    async (silent = false) => {
      setIsLoadingBundle(true);
      try {
        const bundle = await loadPartnerTripFeeBundle();
        setConfig(bundle.config);
        setDraftConfig(bundle.config);
        setFuelPrices(bundle.fuelPrices);
        setOverrides(bundle.overrides);
        setMonthlyMetas(bundle.monthlyMetas);
        setCustomerLogistics(bundle.customerLogistics);
        onCustomerLogisticsUpdated?.(bundle.customerLogistics);
        if (!silent) {
          notify('success', 'รีเฟรชข้อมูลเรียบร้อย', 'อัปเดตเกณฑ์ ราคาน้ำมัน และรายการวิ่งงานล่าสุดแล้ว');
        }
      } catch (err: any) {
        if (!silent) {
          notify('error', 'ไม่สามารถโหลดข้อมูลได้', err?.message || 'กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        setIsLoadingBundle(false);
      }
    },
    [notify, onCustomerLogisticsUpdated]
  );

  useEffect(() => {
    void refreshBundle(true);
  }, [refreshBundle]);

  // Partner driver directory
  const driverDirectory = useMemo(
    () =>
      buildPartnerDriverDirectory({
        fleetVehicles,
        staffList,
        orders,
        overrides,
        yearMonth: selectedYearMonth,
      }),
    [fleetVehicles, staffList, orders, overrides, selectedYearMonth]
  );

  // Auto-select first partner driver if none selected or current key disappeared
  useEffect(() => {
    if (driverDirectory.length === 0) {
      if (selectedDriverKey !== '') setSelectedDriverKey('');
      return;
    }
    if (!selectedDriverKey || !driverDirectory.some((d) => d.driverKey === selectedDriverKey)) {
      setSelectedDriverKey(driverDirectory[0].driverKey);
    }
  }, [driverDirectory, selectedDriverKey]);

  const selectedDriver = useMemo(
    () => driverDirectory.find((d) => d.driverKey === selectedDriverKey) || null,
    [driverDirectory, selectedDriverKey]
  );

  // Main calculated ledger
  const ledger = useMemo(
    () =>
      calculatePartnerTripLedger({
        selectedDriver,
        yearMonth: selectedYearMonth,
        periodMode,
        orders,
        customers,
        customerLogistics,
        fleetVehicles,
        staffList,
        config,
        fuelPrices,
        overrides,
        monthlyMetas,
      }),
    [
      selectedDriver,
      selectedYearMonth,
      periodMode,
      orders,
      customers,
      customerLogistics,
      fleetVehicles,
      staffList,
      config,
      fuelPrices,
      overrides,
      monthlyMetas,
    ]
  );

  // Sync absenceDraft when driver or month changes
  useEffect(() => {
    setAbsenceDraft(String(ledger.monthlyAbsenceDays));
  }, [ledger.monthlyAbsenceDays, selectedDriverKey, selectedYearMonth]);

  // Clear stale inline special drafts when period/driver changes
  useEffect(() => {
    setSpecialDrafts({});
  }, [selectedDriverKey, selectedYearMonth, periodMode]);

  const dateRowSpans = useMemo(
    () => buildDateRowSpanMap(ledger.rows),
    [ledger.rows]
  );

  const missingDistanceRowsCount = useMemo(
    () => ledger.rows.filter((r) => r.distanceMissing).length,
    [ledger.rows]
  );

  const filteredCustomerOptions = useMemo(() => {
    const q = customerSearchTerm.trim().toLowerCase();
    const list = customers || [];
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        (c) =>
          String(c.name || '').toLowerCase().includes(q) ||
          String(c.customerCode || '').toLowerCase().includes(q) ||
          String(c.locationArea || '').toLowerCase().includes(q) ||
          String(c.phone || '').includes(q)
      )
      .slice(0, 60);
  }, [customers, customerSearchTerm]);

  // ============================================================================
  // Inline Special Amount Save
  // ============================================================================
  const handleCommitInlineSpecial = async (row: PartnerTripCalculatedRow, rawVal: string) => {
    if (!canEdit) return;
    const parsed = round2(parseNonNegNumber(rawVal, 0));
    setSpecialDrafts((prev) => {
      const next = { ...prev };
      delete next[row.entryId];
      return next;
    });
    if (Math.abs(parsed - row.specialAmount) < 0.001) return;

    const existing = overrides.find((o) => o.entryId === row.entryId);
    const updatedRecord: PartnerTripEntryOverride = existing
      ? {
          ...existing,
          specialAmount: parsed,
          isDeleted: false,
        }
      : {
          entryId: row.entryId,
          sourceType: row.sourceType,
          driverKey: row.driverKey,
          driverName: row.driverName,
          vehiclePlate: row.vehiclePlate,
          tripDate: row.tripDate,
          specialAmount: parsed,
        };

    const res = await upsertPartnerTripEntryOverride(
      updatedRecord,
      overrides,
      currentUser.fullName
    );
    setOverrides(res.list);
    notify('success', 'บันทึกค่าพิเศษแล้ว', `${row.customerName}: ${formatNumber2(parsed)} บาท`);
  };

  // ============================================================================
  // Monthly Absence Days Save
  // ============================================================================
  const handleCommitAbsenceDays = async (rawVal: string) => {
    if (!canEdit || !selectedDriver) return;
    const days = Math.max(0, Math.round(parseNonNegNumber(rawVal, 0)));
    setAbsenceDraft(String(days));
    if (days === ledger.monthlyAbsenceDays) return;

    const metaKey = buildPartnerMonthlyMetaKey(ledger.yearMonth, selectedDriver.driverKey);
    const res = await upsertPartnerMonthlyMeta(
      {
        metaKey,
        yearMonth: ledger.yearMonth,
        driverKey: selectedDriver.driverKey,
        driverName: selectedDriver.driverName,
        absenceDays: days,
      },
      monthlyMetas,
      currentUser.fullName
    );
    setMonthlyMetas(res.list);
    notify(
      'success',
      'บันทึกจำนวนวันลา/ขาดงานแล้ว',
      `${selectedDriver.driverName}: ${days} วัน (คำนวณ Step 1 อัตโนมัติแล้ว)`
    );
  };

  // ============================================================================
  // Add / Edit Row Modal Handlers
  // ============================================================================
  const getDefaultModalDate = () =>
    periodMode === 'second_half'
      ? `${ledger.yearMonth}-16`
      : ledger.yearMonth === getCurrentYearMonth()
        ? getTodayIso()
        : `${ledger.yearMonth}-01`;

  const openCreateTripModal = () => {
    if (!canEdit) return;
    setCustomerSearchTerm('');
    setRowModal({
      mode: 'create',
      entryId: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'manual',
      hasExistingOverride: false,
      tripDate: getDefaultModalDate(),
      selectedCustomerId: '',
      customerCode: '',
      customerName: '',
      billNumber: '',
      locationArea: '',
      vehiclePlate: selectedDriver?.vehiclePlate || '',
      qty350ml: '',
      qty600ml: '',
      qty1500ml: '',
      freebie600ml: '',
      dishSoapCartons: '',
      oneWayDistanceKm: '',
      roundTripDistanceOverride: '',
      waterTripFeeMode: 'auto',
      waterTripFeeCustom: '',
      dishSoapFeeOverride: '',
      specialAmount: '',
      isDayOff: false,
      dayOffReason: '',
      notes: '',
      saveToCustomerDirectory: true,
    });
  };

  const openAddDayOffModal = () => {
    if (!canEdit || !selectedDriver) return;
    setCustomerSearchTerm('');
    setRowModal({
      mode: 'create',
      entryId: `dayoff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'manual',
      hasExistingOverride: false,
      tripDate: getDefaultModalDate(),
      selectedCustomerId: '',
      customerCode: '',
      customerName: 'วันหยุด / ไม่ได้ออกวิ่งงาน',
      billNumber: '',
      locationArea: '',
      vehiclePlate: selectedDriver.vehiclePlate || '',
      qty350ml: '',
      qty600ml: '',
      qty1500ml: '',
      freebie600ml: '',
      dishSoapCartons: '',
      oneWayDistanceKm: '',
      roundTripDistanceOverride: '',
      waterTripFeeMode: 'auto',
      waterTripFeeCustom: '',
      dishSoapFeeOverride: '',
      specialAmount: '',
      isDayOff: true,
      dayOffReason: 'ลาป่วย',
      notes: '',
      saveToCustomerDirectory: false,
    });
  };

  const openEditTripModal = (row: PartnerTripCalculatedRow) => {
    if (!canEdit) return;
    setCustomerSearchTerm('');
    setRowModal({
      mode: 'edit',
      entryId: row.entryId,
      sourceType: row.sourceType,
      hasExistingOverride: row.hasOverride,
      tripDate: row.tripDate,
      selectedCustomerId: row.customerId || '',
      customerCode: row.customerCode || '',
      customerName: row.isDayOff ? '' : row.customerName || '',
      billNumber: row.billNumber || '',
      locationArea: row.isDayOff ? '' : row.locationArea || '',
      vehiclePlate: row.vehiclePlate || selectedDriver?.vehiclePlate || '',
      qty350ml: row.qty350ml > 0 ? String(row.qty350ml) : '',
      qty600ml: row.qty600ml > 0 ? String(row.qty600ml) : '',
      qty1500ml: row.qty1500ml > 0 ? String(row.qty1500ml) : '',
      freebie600ml: row.freebie600ml > 0 ? String(row.freebie600ml) : '',
      dishSoapCartons: row.dishSoapCartons > 0 ? String(row.dishSoapCartons) : '',
      oneWayDistanceKm:
        row.oneWayDistanceKm !== null && row.oneWayDistanceKm !== undefined
          ? String(row.oneWayDistanceKm)
          : row.roundTripDistanceKm > 0
            ? String(round2(row.roundTripDistanceKm / 2))
            : '',
      roundTripDistanceOverride:
        row.override?.roundTripDistanceKm !== undefined && row.override?.roundTripDistanceKm !== null
          ? String(row.override.roundTripDistanceKm)
          : '',
      waterTripFeeMode: row.waterTripFeeIsOverridden ? 'custom' : 'auto',
      waterTripFeeCustom: row.waterTripFeeIsOverridden ? String(row.waterTripFee) : '',
      dishSoapFeeOverride: row.dishSoapTripFeeIsOverridden ? String(row.dishSoapTripFee) : '',
      specialAmount: row.specialAmount > 0 ? String(row.specialAmount) : '',
      isDayOff: row.isDayOff,
      dayOffReason: row.dayOffReason || '',
      notes: row.override?.note || '',
      saveToCustomerDirectory: !row.isDayOff && (row.distanceMissing || !row.customerCode),
    });
  };

  const handleSelectCustomerInModal = (customerId: string) => {
    if (!rowModal) return;
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) {
      setRowModal({ ...rowModal, selectedCustomerId: '' });
      return;
    }
    const metaById = customerLogistics[`id:${cust.id}`];
    const resolvedCode = cust.customerCode || metaById?.customerCode || rowModal.customerCode;
    const resolvedArea =
      cust.locationArea ||
      metaById?.locationArea ||
      extractLocationAreaFromAddress(cust.address) ||
      rowModal.locationArea;
    const resolvedOneWay =
      typeof cust.oneWayDistanceKm === 'number' && Number.isFinite(cust.oneWayDistanceKm)
        ? String(cust.oneWayDistanceKm)
        : typeof metaById?.oneWayDistanceKm === 'number' && Number.isFinite(metaById.oneWayDistanceKm)
          ? String(metaById.oneWayDistanceKm)
          : rowModal.oneWayDistanceKm;

    setRowModal({
      ...rowModal,
      selectedCustomerId: cust.id,
      customerName: cust.name,
      customerCode: resolvedCode,
      locationArea: resolvedArea,
      oneWayDistanceKm: resolvedOneWay,
      roundTripDistanceOverride: '',
    });
  };

  // Live preview inside Row Modal
  const rowModalPreview = useMemo(() => {
    if (!rowModal) return null;
    const q350 = parseNonNegNumber(rowModal.qty350ml, 0);
    const q600 = parseNonNegNumber(rowModal.qty600ml, 0);
    const q1500 = parseNonNegNumber(rowModal.qty1500ml, 0);
    const qFree = parseNonNegNumber(rowModal.freebie600ml, 0);
    const soap = parseNonNegNumber(rowModal.dishSoapCartons, 0);
    const totalPacks = round2(q350 + q600 + q1500 + qFree);
    const weightKg = round2(
      q350 * config.weight350mlKg +
        (q600 + qFree) * config.weight600mlKg +
        q1500 * config.weight1500mlKg +
        soap * config.weightDishSoapKg
    );
    const oneWay = parseOptionalNonNeg(rowModal.oneWayDistanceKm);
    const rtOverride = parseOptionalNonNeg(rowModal.roundTripDistanceOverride);
    const roundTripKm =
      rtOverride !== null ? round2(rtOverride) : oneWay !== null ? round2(oneWay * 2) : 0;

    const fuelInfo = resolveFuelPriceForDate(
      rowModal.tripDate || getTodayIso(),
      fuelPrices,
      config.fallbackFuelPrice
    );
    const autoWaterFee = resolvePartnerWaterTripFee(totalPacks, config);
    const waterFee =
      rowModal.waterTripFeeMode === 'custom'
        ? round2(parseNonNegNumber(rowModal.waterTripFeeCustom, autoWaterFee))
        : autoWaterFee;

    const soapOverride = parseOptionalNonNeg(rowModal.dishSoapFeeOverride);
    const soapFee =
      soapOverride !== null ? round2(soapOverride) : round2(soap * config.dishSoapRatePerCarton);
    const special = round2(parseNonNegNumber(rowModal.specialAmount, 0));
    const kmPerLiter = config.fuelConsumptionKmPerLiter > 0 ? config.fuelConsumptionKmPerLiter : 10;
    const fuelCost = round2((roundTripKm / kmPerLiter) * fuelInfo.price);
    const miscCost = round2(roundTripKm * config.miscCostPerKm);
    const totalCost = round2(waterFee + soapFee + special + fuelCost + miscCost);
    const avgPerPack = totalPacks > 0 ? round3(totalCost / totalPacks) : 0;

    return {
      totalPacks,
      weightKg,
      roundTripKm,
      fuelPrice: fuelInfo.price,
      autoWaterFee,
      waterFee,
      soapFee,
      special,
      fuelCost,
      miscCost,
      totalCost,
      avgPerPack,
    };
  }, [rowModal, config, fuelPrices]);

  const handleSaveRowModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rowModal || !selectedDriver) return;
    if (!rowModal.tripDate.trim()) {
      notify('error', 'กรุณาระบุวันที่');
      return;
    }
    if (!rowModal.isDayOff && !rowModal.customerName.trim()) {
      notify('error', 'กรุณาระบุชื่อลูกค้า');
      return;
    }

    setIsSavingRow(true);
    try {
      const cleanDate = rowModal.tripDate.slice(0, 10);
      const dayOffReasonText = rowModal.dayOffReason.trim() || 'วันหยุด';
      const oneWay = rowModal.isDayOff ? null : parseOptionalNonNeg(rowModal.oneWayDistanceKm);
      const rtOverride = rowModal.isDayOff
        ? null
        : parseOptionalNonNeg(rowModal.roundTripDistanceOverride);
      const waterOverride =
        !rowModal.isDayOff && rowModal.waterTripFeeMode === 'custom'
          ? parseOptionalNonNeg(rowModal.waterTripFeeCustom)
          : null;
      const soapOverride = rowModal.isDayOff
        ? null
        : parseOptionalNonNeg(rowModal.dishSoapFeeOverride);

      const record: PartnerTripEntryOverride = rowModal.isDayOff
        ? {
            entryId: rowModal.entryId,
            sourceType: rowModal.sourceType,
            driverKey: selectedDriver.driverKey,
            driverName: selectedDriver.driverName,
            vehiclePlate: rowModal.vehiclePlate.trim() || selectedDriver.vehiclePlate,
            tripDate: cleanDate,
            customerCode: '',
            customerName: 'วันหยุด / ไม่ได้ออกวิ่งงาน',
            billNumber: '',
            locationArea: dayOffReasonText,
            qty350ml: 0,
            qty600ml: 0,
            qty1500ml: 0,
            freebie600ml: 0,
            dishSoapCartons: 0,
            oneWayDistanceKm: null,
            roundTripDistanceKm: null,
            waterTripFeeOverride: null,
            dishSoapFeeOverride: null,
            specialAmount: 0,
            isDayOff: true,
            dayOffReason: dayOffReasonText,
            note: dayOffReasonText,
            isDeleted: false,
          }
        : {
            entryId: rowModal.entryId,
            sourceType: rowModal.sourceType,
            driverKey: selectedDriver.driverKey,
            driverName: selectedDriver.driverName,
            vehiclePlate: rowModal.vehiclePlate.trim() || selectedDriver.vehiclePlate,
            tripDate: cleanDate,
            customerCode: rowModal.customerCode.trim(),
            customerName: rowModal.customerName.trim(),
            billNumber: rowModal.billNumber.trim(),
            locationArea: rowModal.locationArea.trim(),
            qty350ml: round2(parseNonNegNumber(rowModal.qty350ml, 0)),
            qty600ml: round2(parseNonNegNumber(rowModal.qty600ml, 0)),
            qty1500ml: round2(parseNonNegNumber(rowModal.qty1500ml, 0)),
            freebie600ml: round2(parseNonNegNumber(rowModal.freebie600ml, 0)),
            dishSoapCartons: round2(parseNonNegNumber(rowModal.dishSoapCartons, 0)),
            oneWayDistanceKm: oneWay,
            roundTripDistanceKm: rtOverride,
            waterTripFeeOverride: waterOverride,
            dishSoapFeeOverride: soapOverride,
            specialAmount: round2(parseNonNegNumber(rowModal.specialAmount, 0)),
            isDayOff: false,
            dayOffReason: '',
            note: rowModal.notes.trim() || undefined,
            isDeleted: false,
          };

      const res = await upsertPartnerTripEntryOverride(record, overrides, currentUser.fullName);
      setOverrides(res.list);

      // Optional: save logistics fields back to Customer Directory so future trips inherit automatically
      if (
        !rowModal.isDayOff &&
        rowModal.saveToCustomerDirectory &&
        (rowModal.customerCode.trim() || rowModal.locationArea.trim() || oneWay !== null)
      ) {
        const logRes = await upsertCustomerLogisticsEntry(
          {
            customerId: rowModal.selectedCustomerId || undefined,
            customerName: rowModal.customerName.trim(),
            customerCode: rowModal.customerCode.trim(),
            locationArea: rowModal.locationArea.trim(),
            oneWayDistanceKm: oneWay,
          },
          currentUser.fullName
        );
        setCustomerLogistics(logRes.map);
        onCustomerLogisticsUpdated?.(logRes.map);
      }

      notify(
        'success',
        record.isDayOff
          ? 'บันทึกวันหยุดเรียบร้อย'
          : rowModal.mode === 'create'
            ? 'เพิ่มรายการวิ่งงานแล้ว'
            : 'บันทึกรายการวิ่งงานแล้ว',
        record.isDayOff
          ? `วันที่ ${formatDateShortSlash(record.tripDate)} — ${record.dayOffReason}`
          : `${record.customerName} (${formatDateShortSlash(record.tripDate)})`
      );
      setRowModal(null);
    } finally {
      setIsSavingRow(false);
    }
  };

  const handleResetOrderRowToAuto = async () => {
    if (!rowModal || rowModal.sourceType !== 'order') return;
    setIsSavingRow(true);
    try {
      const res = await deletePartnerTripEntryOverride(
        rowModal.entryId,
        overrides,
        currentUser.fullName
      );
      setOverrides(res.list);
      notify('info', 'คืนค่าอัตโนมัติจากออเดอร์แล้ว', rowModal.customerName);
      setRowModal(null);
    } finally {
      setIsSavingRow(false);
    }
  };

  const requestDeleteRow = (row: PartnerTripCalculatedRow) => {
    if (!canEdit) return;
    setConfirmState({
      title: row.isDayOff
        ? 'ลบรายการวันหยุดนี้?'
        : row.sourceType === 'manual'
          ? 'ลบรายการวิ่งงานนี้?'
          : 'ซ่อนรายการนี้ออกจากใบสรุป?',
      message: row.isDayOff
        ? `ต้องการลบวันหยุดวันที่ ${formatDateShortSlash(row.tripDate)} (${row.dayOffReason || 'วันหยุด'}) ออกจากตารางหรือไม่?`
        : row.sourceType === 'manual'
          ? `ต้องการลบรายการ "${row.customerName}" วันที่ ${formatDateShortSlash(row.tripDate)} ออกจากตารางค่าเที่ยวหรือไม่?`
          : `ต้องการซ่อนออเดอร์ "${row.customerName}" (บิล ${row.billNumber || '-'}) ออกจากตารางสรุปค่าเที่ยวรถร่วมหรือไม่? (ข้อมูลออเดอร์ต้นฉบับจะไม่ถูกลบ)`,
      confirmLabel: row.isDayOff
        ? 'ลบวันหยุด'
        : row.sourceType === 'manual'
          ? 'ลบรายการ'
          : 'ซ่อนจากใบสรุป',
      tone: 'danger',
      onConfirm: async () => {
        if (row.sourceType === 'manual') {
          const res = await deletePartnerTripEntryOverride(
            row.entryId,
            overrides,
            currentUser.fullName
          );
          setOverrides(res.list);
          notify(
            'success',
            row.isDayOff ? 'ลบวันหยุดแล้ว' : 'ลบรายการแล้ว',
            row.isDayOff
              ? `${formatDateShortSlash(row.tripDate)} (${row.dayOffReason || 'วันหยุด'})`
              : row.customerName
          );
        } else {
          const existing = overrides.find((o) => o.entryId === row.entryId);
          const hiddenRec: PartnerTripEntryOverride = existing
            ? { ...existing, isDeleted: true }
            : {
                entryId: row.entryId,
                sourceType: 'order',
                driverKey: row.driverKey,
                driverName: row.driverName,
                vehiclePlate: row.vehiclePlate,
                tripDate: row.tripDate,
                isDeleted: true,
              };
          const res = await upsertPartnerTripEntryOverride(
            hiddenRec,
            overrides,
            currentUser.fullName
          );
          setOverrides(res.list);
          notify('info', 'ซ่อนรายการออกจากใบสรุปแล้ว', row.customerName);
        }
        setConfirmState(null);
      },
    });
  };

  // ============================================================================
  // Settings / Criteria Handlers
  // ============================================================================
  const handleSaveConfig = async () => {
    if (!canEdit) return;
    setIsSavingConfig(true);
    try {
      const res = await persistPartnerTripFeeConfig(draftConfig, currentUser.fullName);
      setConfig(res.config);
      setDraftConfig(res.config);
      notify(
        'success',
        'บันทึกเกณฑ์ค่าเที่ยวรถร่วมแล้ว',
        res.syncedToCloud
          ? 'ซิงค์เกณฑ์ขึ้นระบบคลาวด์และคำนวณตารางใหม่เรียบร้อย'
          : 'บันทึกเกณฑ์ในเครื่องและคำนวณตารางใหม่เรียบร้อย'
      );
    } catch (err: any) {
      notify('error', 'บันทึกเกณฑ์ไม่สำเร็จ', err?.message || 'กรุณาลองใหม่');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleResetDefaultConfig = () => {
    setDraftConfig({
      ...DEFAULT_PARTNER_TRIP_FEE_CONFIG,
      packRateTiers: DEFAULT_PARTNER_PACK_RATE_TIERS.map((t) => ({ ...t })),
      incentiveSteps: DEFAULT_PARTNER_INCENTIVE_STEPS.map((s) => ({ ...s })),
    });
    notify('info', 'โหลดค่าเกณฑ์เริ่มต้นแล้ว', 'กดปุ่ม "บันทึกเกณฑ์ทั้งหมด" เพื่อยืนยันการใช้งาน');
  };

  const updateTier = (idx: number, patch: Partial<PartnerTripPackRateTier>) => {
    setDraftConfig((prev) => {
      const next = prev.packRateTiers.map((t, i) => (i === idx ? { ...t, ...patch } : t));
      return { ...prev, packRateTiers: next };
    });
  };

  const addTier = () => {
    setDraftConfig((prev) => {
      const last = prev.packRateTiers[prev.packRateTiers.length - 1];
      const nextThreshold = (last?.packThreshold || 550) + 50;
      const nextFee = (last?.feeAmount || 850) + 90;
      return {
        ...prev,
        packRateTiers: [
          ...prev.packRateTiers,
          {
            id: `pack_${Date.now()}`,
            packThreshold: nextThreshold,
            feeAmount: nextFee,
            label: `เรท ${nextThreshold} แพ็ค`,
          },
        ],
      };
    });
  };

  const removeTier = (idx: number) => {
    setDraftConfig((prev) => {
      if (prev.packRateTiers.length <= 1) return prev;
      return {
        ...prev,
        packRateTiers: prev.packRateTiers.filter((_, i) => i !== idx),
      };
    });
  };

  const updateIncentiveStep = (idx: number, patch: Partial<PartnerTripIncentiveStep>) => {
    setDraftConfig((prev) => {
      const next = prev.incentiveSteps.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, incentiveSteps: next };
    });
  };

  const addIncentiveStep = () => {
    setDraftConfig((prev) => {
      const last = prev.incentiveSteps[prev.incentiveSteps.length - 1];
      const stepNum = (last?.stepNumber || prev.incentiveSteps.length) + 1;
      const minTrips = (last?.minMonthlyTrips || 104) + 13;
      return {
        ...prev,
        incentiveSteps: [
          ...prev.incentiveSteps,
          {
            stepNumber: stepNum,
            minMonthlyTrips: minTrips,
            bonusAmount: 1000,
            requireZeroAbsence: false,
            description: `ทำรอบได้ ${minTrips} เที่ยวขึ้นไป`,
          },
        ],
      };
    });
  };

  const removeIncentiveStep = (idx: number) => {
    setDraftConfig((prev) => {
      if (prev.incentiveSteps.length <= 1) return prev;
      return {
        ...prev,
        incentiveSteps: prev.incentiveSteps
          .filter((_, i) => i !== idx)
          .map((s, i) => ({ ...s, stepNumber: i + 1 })),
      };
    });
  };

  // ============================================================================
  // Fuel Price Handlers
  // ============================================================================
  const handleAutoFetchPttDiesel = async () => {
    if (!canEdit) return;
    setIsFetchingFuel(true);
    try {
      const result = await fetchTodayPttFuelPrice(true);
      if (result.success && result.date && result.price && result.price > 0) {
        const rec: DailyFuelPriceRecord = {
          priceDate: String(result.date).slice(0, 10),
          fuelType: result.fuelType || 'ดีเซล (ปตท.)',
          pricePerLiter: round2(result.price),
          source: result.source || 'ปตท. อัตโนมัติ',
          isManualOverride: false,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser.fullName,
        };
        await upsertDailyFuelPriceRecord(rec, currentUser.fullName);
        setFuelPrices(loadLocalDailyFuelPrices());
        notify(
          'success',
          'ดึงราคาน้ำมันดีเซล ปตท. สำเร็จ',
          `วันที่ ${formatDateShortSlash(rec.priceDate)}: ${formatNumber2(rec.pricePerLiter)} บาท/ลิตร`
        );
      } else {
        notify('error', 'ไม่สามารถดึงราคาน้ำมันได้', result.error || 'กรุณากรอกราคาด้วยตนเอง');
      }
    } finally {
      setIsFetchingFuel(false);
    }
  };

  const handleSaveManualFuelPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const price = parseNonNegNumber(newFuelPrice, 0);
    if (!newFuelDate || price <= 0) {
      notify('error', 'กรุณาระบุวันที่และราคาน้ำมันให้ถูกต้อง');
      return;
    }
    setIsSavingFuel(true);
    try {
      const rec: DailyFuelPriceRecord = {
        priceDate: newFuelDate.slice(0, 10),
        fuelType: 'ดีเซล (ปตท.)',
        pricePerLiter: round2(price),
        source: 'กรอกเอง (ค่าเที่ยวรถร่วม)',
        isManualOverride: true,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.fullName,
      };
      await upsertDailyFuelPriceRecord(rec, currentUser.fullName);
      setFuelPrices(loadLocalDailyFuelPrices());
      setNewFuelPrice('');
      notify(
        'success',
        'บันทึกราคาน้ำมันรายวันแล้ว',
        `${formatDateShortSlash(rec.priceDate)} = ${formatNumber2(rec.pricePerLiter)} บาท/ลิตร`
      );
    } finally {
      setIsSavingFuel(false);
    }
  };

  const requestDeleteFuelPrice = (priceDate: string) => {
    if (!canEdit) return;
    setConfirmState({
      title: 'ลบราคาน้ำมันรายวันนี้?',
      message: `ต้องการลบข้อมูลราคาน้ำมันของวันที่ ${formatDateShortSlash(priceDate)} ออกจากระบบหรือไม่?`,
      confirmLabel: 'ลบราคาน้ำมัน',
      tone: 'danger',
      onConfirm: async () => {
        await deleteDailyFuelPriceRecord(priceDate);
        setFuelPrices(loadLocalDailyFuelPrices());
        notify('info', 'ลบราคาน้ำมันแล้ว', formatDateShortSlash(priceDate));
        setConfirmState(null);
      },
    });
  };

  // ============================================================================
  // Render
  // ============================================================================
  const steps4 = [0, 1, 2, 3].map((idx) => ledger.incentiveResults[idx]);

  return (
    <div className="space-y-4 pb-8">
      {/* Page Header & Tab Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight truncate">
              ค่าเที่ยวรถร่วม
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              คำนวณค่าเที่ยวตามเรทแพ็ค · ระยะทางไป-กลับ · ค่าน้ำมันรายวัน · ค่าเบ็ดเตล็ด · Incentive Step 1-4
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200/80">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                activeTab === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>สรุปค่าเที่ยวรถร่วม</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                activeTab === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>เกณฑ์และราคาน้ำมัน</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void refreshBundle(false)}
            disabled={isLoadingBundle}
            className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBundle ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">รีเฟรช</span>
          </button>
        </div>
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: LEDGER SUMMARY                                                */}
      {/* ==================================================================== */}
      {activeTab === 'ledger' ? (
        <>
          {/* Filter & Action Toolbar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col xl:flex-row xl:items-end justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
              {/* Driver Selector */}
              <div className="min-w-0">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  รถร่วม / พนักงานขับรถ
                </label>
                <select
                  value={selectedDriverKey}
                  onChange={(e) => setSelectedDriverKey(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  {driverDirectory.length === 0 ? (
                    <option value="">-- ยังไม่มีข้อมูลรถร่วมในทะเบียนรถ --</option>
                  ) : (
                    driverDirectory.map((d) => (
                      <option key={d.driverKey} value={d.driverKey}>
                        {d.driverName}
                        {d.vehiclePlate ? ` (${d.vehiclePlate})` : ''} — {d.monthTripCount} เที่ยว
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Month Picker */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  เดือนสรุป ({formatThaiMonthLabel(selectedYearMonth)})
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedYearMonth((prev) => shiftYearMonth(prev, -1))}
                    className="h-9 w-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 shrink-0"
                    title="เดือนก่อนหน้า"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="relative flex-1">
                    <input
                      type="month"
                      value={selectedYearMonth}
                      onChange={(e) => e.target.value && setSelectedYearMonth(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedYearMonth((prev) => shiftYearMonth(prev, 1))}
                    className="h-9 w-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 shrink-0"
                    title="เดือนถัดไป"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Period Segmented Selector */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  งวดสรุปยอด
                </label>
                <div className="grid grid-cols-3 bg-slate-100 p-0.5 rounded-xl border border-slate-200/80 h-9">
                  {(
                    [
                      { id: 'first_half', label: 'งวด 1-15' },
                      { id: 'second_half', label: 'งวด 16-สิ้นเดือน' },
                      { id: 'full_month', label: 'ทั้งเดือน' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPeriodMode(opt.id)}
                      className={`rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap px-1.5 ${
                        periodMode === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canEdit && selectedDriver && (
                <>
                  <button
                    type="button"
                    onClick={openAddDayOffModal}
                    className="h-9 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Moon className="w-3.5 h-3.5 text-amber-400" />
                    <span>เพิ่มวันหยุด</span>
                  </button>
                  <button
                    type="button"
                    onClick={openCreateTripModal}
                    className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>เพิ่มเที่ยวเอง</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => printPartnerTripFees(ledger, config)}
                disabled={!selectedDriver}
                className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>พิมพ์ใบสรุป</span>
              </button>
              <button
                type="button"
                onClick={() => exportPartnerTripFeesToExcel(ledger, config, fuelPrices)}
                disabled={!selectedDriver}
                className="h-9 px-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/70 text-emerald-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ส่งออก Excel</span>
              </button>
            </div>
          </div>

          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500">จำนวนเที่ยวในงวด</span>
                {ledger.periodDayOffCount > 0 && (
                  <span className="text-[11px] font-bold text-zinc-900 tabular-nums">
                    หยุด {ledger.periodDayOffCount} วัน
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                  {ledger.periodActiveTripCount}
                </span>
                <span className="text-xs font-semibold text-slate-500">เที่ยว</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                สะสมทั้งเดือน {ledger.monthlyTripCount} เที่ยว · ลา/หยุด {ledger.monthlyAbsenceDays} วัน
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-[11px] font-semibold text-slate-500">จำนวนแพ็ครวมงวดนี้</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                  {formatNumber2(ledger.totals.totalWaterPacks)}
                </span>
                <span className="text-xs font-semibold text-slate-500">แพ็ค</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                น้ำยาล้างจาน {formatNumber2(ledger.totals.dishSoapCartons)} ลัง · ระยะรวม{' '}
                {formatNumber2(ledger.totals.roundTripDistanceKm)} กม.
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-[11px] font-semibold text-slate-500">
                Total Price งวด {ledger.periodCodeLabel}
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                  ฿{formatNumber2(ledger.totals.totalPriceBeforeIncentive)}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                ค่าเที่ยว {formatNumber2(ledger.totals.waterTripFee)} · น้ำมัน{' '}
                {formatNumber2(ledger.totals.fuelCost)} · เบ็ดเตล็ด{' '}
                {formatNumber2(ledger.totals.miscCost)}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <div className="text-[11px] font-semibold text-slate-500">
                {ledger.showIncentiveInPeriod
                  ? 'รวมทั้งสิ้นสุทธิ (รวม Incentive)'
                  : 'Incentive สะสมทั้งเดือน (จ่ายงวดหลัง)'}
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span
                  className={`text-2xl font-extrabold tabular-nums ${
                    ledger.showIncentiveInPeriod ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  ฿
                  {formatNumber2(
                    ledger.showIncentiveInPeriod
                      ? ledger.grandTotalWithIncentive
                      : ledger.incentiveTotalEarned
                  )}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {ledger.showIncentiveInPeriod
                  ? `Incentive +${formatNumber2(ledger.incentiveAppliedToPeriod)} ฿ · เฉลี่ย ${formatNumber3(ledger.grandAvgCostPerPack)} ฿/แพ็ค`
                  : `เฉลี่ยในงวด ${formatNumber3(ledger.averages.avgCostPerPack)} ฿/แพ็ค`}
              </div>
            </div>
          </div>

          {/* Missing Distance Hint */}
          {missingDistanceRowsCount > 0 && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  พบ <strong>{missingDistanceRowsCount}</strong> เที่ยวที่ยังไม่มีข้อมูลระยะทางลูกค้า
                  (ค่าน้ำมันและเบ็ดเตล็ดจะเป็น 0) — กดปุ่มแก้ไขที่แถวเพื่อกรอกระยะทางขาเดียวและบันทึกกลับไปที่ข้อมูลลูกค้าได้ทันที
                </span>
              </div>
            </div>
          )}

          {/* Main 22-Column Accounting Form Sheet */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            {/* Document Title Bar matching reference spreadsheet */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <span className="text-base font-extrabold text-slate-900 truncate">
                  {ledger.driverName}
                </span>
                {ledger.vehiclePlate && (
                  <span className="text-xs font-semibold text-slate-500">
                    ทะเบียน {ledger.vehiclePlate}
                  </span>
                )}
              </div>
              <div className="text-xs sm:text-sm font-bold text-slate-800 tabular-nums">
                เลขที่ {ledger.periodCodeLabel}
              </div>
            </div>

            {!selectedDriver ? (
              <div className="py-16 px-6 text-center">
                <Truck className="w-9 h-9 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">ยังไม่มีข้อมูลรถร่วมในระบบ</p>
                <p className="text-xs text-slate-500 mt-1">
                  กรุณาเพิ่มรถประเภท "รถร่วม" ในเมนูจัดการทะเบียนรถก่อน หรือตรวจสอบรายการวิ่งงาน
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[11px] leading-snug text-slate-900 min-w-[1440px]">
                  <thead>
                    <tr className="bg-slate-50 text-slate-800">
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-10">
                        ลำดับ
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        วันที่
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        รหัสลูกค้า
                      </th>
                      <th className="border border-slate-300 px-2 py-2 text-center font-bold min-w-[165px]">
                        ชื่อลูกค้า
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-24">
                        เลขที่บิล
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold min-w-[95px]">
                        สถานที่
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        ไอโอร่า/ยาวาย 350 ml. (แพ็ค)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        ไอโอร่า/ยาวาย 600 ml. (แพ็ค)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        ไอโอร่า/ยาวาย 1500 ml. (แพ็ค)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        แถม 600ml. (แพ็ค)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16 bg-slate-100/70">
                        รวม
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        น้ำยาล้างจาน โมโม่ 545 g. (ลัง)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        ราคาน้ำมัน
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ทะเบียน
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        น้ำหนัก
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                        ระยะทาง
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ค่าเที่ยว
                        <br />
                        (น้ำดื่ม)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ค่าเที่ยว
                        <br />
                        (น้ำยาล้างจาน)
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        พิเศษ
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ค่าน้ำมัน
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ค่าใช้จ่ายเบ็ดเตล็ด
                      </th>
                      <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-20">
                        ค่าขนส่งเฉลี่ย
                      </th>
                      {canEdit && (
                        <th className="border border-slate-300 px-1.5 py-2 text-center font-bold w-16">
                          จัดการ
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={canEdit ? 23 : 22}
                          className="border border-slate-300 py-12 text-center text-slate-500"
                        >
                          <div className="font-semibold text-slate-700">
                            ยังไม่มีรายการวิ่งงานในงวด {ledger.periodCodeLabel}
                          </div>
                          <div className="text-[11px] mt-1">
                            ระบบจะดึงออเดอร์เซลล์ที่จ่ายให้รถคันนี้มาแสดงอัตโนมัติ หรือกด "+ เพิ่มเที่ยวเอง" ด้านบน
                          </div>
                        </td>
                      </tr>
                    ) : (
                      ledger.rows.map((row, idx) => {
                        const span = dateRowSpans[idx];
                        if (row.isDayOff) {
                          return (
                            <tr
                              key={row.entryId}
                              className="bg-zinc-950 text-white hover:bg-zinc-900 transition-colors"
                            >
                              <td className="border border-zinc-800 px-1.5 py-2 text-center tabular-nums text-zinc-400">
                                -
                              </td>
                              {span > 0 && (
                                <td
                                  rowSpan={span}
                                  className="border border-zinc-800 px-1.5 py-2 text-center align-middle tabular-nums font-bold bg-zinc-950 text-white whitespace-nowrap"
                                >
                                  {formatDateShortSlash(row.tripDate)}
                                </td>
                              )}
                              <td className="border border-zinc-800 px-1.5 py-2 text-center text-zinc-500">
                                -
                              </td>
                              <td className="border border-zinc-800 px-2 py-2 text-left font-bold text-white">
                                <span className="inline-flex items-center gap-1.5">
                                  <Moon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span>วันหยุด / ไม่ได้ออกวิ่งงาน</span>
                                </span>
                              </td>
                              <td
                                colSpan={2}
                                className="border border-zinc-800 px-2 py-2 text-center font-bold text-amber-300"
                              >
                                {row.dayOffReason || 'วันหยุด'}
                              </td>
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800 px-1.5 py-2 text-center whitespace-nowrap text-zinc-200">
                                {row.vehiclePlate || '-'}
                              </td>
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              <td className="border border-zinc-800" />
                              {canEdit && (
                                <td className="border border-zinc-800 px-1 py-1 text-center whitespace-nowrap">
                                  <div className="inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditTripModal(row)}
                                      className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-amber-300"
                                      title="แก้ไขวันหยุด"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteRow(row)}
                                      className="p-1 rounded hover:bg-red-950 text-zinc-400 hover:text-red-400"
                                      title="ลบวันหยุด"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        }

                        const inlineVal =
                          specialDrafts[row.entryId] !== undefined
                            ? specialDrafts[row.entryId]
                            : row.specialAmount > 0
                              ? String(row.specialAmount)
                              : '';

                        return (
                          <tr
                            key={row.entryId}
                            className="hover:bg-blue-50/30 transition-colors"
                          >
                            <td className="border border-slate-300 px-1.5 py-1.5 text-center tabular-nums text-slate-700">
                              {row.rowIndex}
                            </td>
                            {span > 0 && (
                              <td
                                rowSpan={span}
                                className="border border-slate-300 px-1.5 py-1.5 text-center align-middle tabular-nums font-semibold bg-white text-slate-800 whitespace-nowrap"
                              >
                                {formatDateShortSlash(row.tripDate)}
                              </td>
                            )}
                            <td className="border border-slate-300 px-1.5 py-1.5 text-center font-mono text-[10.5px] text-slate-700 whitespace-nowrap">
                              {row.customerCode || '-'}
                            </td>
                            <td className="border border-slate-300 px-2 py-1.5 text-left font-medium text-slate-900">
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate">{row.customerName}</span>
                                {row.sourceType === 'manual' && (
                                  <span className="text-[9.5px] font-semibold text-blue-700 shrink-0">
                                    เพิ่มเอง
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-center font-mono text-[10.5px] text-slate-700 whitespace-nowrap">
                              {row.billNumber || '-'}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-center text-slate-700">
                              {row.locationArea || '-'}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.qty350ml, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.qty600ml, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.qty1500ml, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.freebie600ml, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums font-semibold bg-slate-50/60">
                              {formatNumber2(row.totalWaterPacks, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.dishSoapCartons, true)}
                            </td>
                            <td
                              className={`border border-slate-300 px-1.5 py-1.5 text-right tabular-nums ${
                                row.fuelPriceIsFallback ? 'text-amber-700' : 'text-slate-800'
                              }`}
                              title={
                                row.fuelPriceIsFallback
                                  ? 'ใช้ราคาน้ำมันสำรอง (ยังไม่มีราคาน้ำมันของวันนี้)'
                                  : 'ราคาน้ำมันดีเซล ปตท. ประจำวัน'
                              }
                            >
                              {formatNumber2(row.fuelPriceUsed)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-center whitespace-nowrap text-slate-700">
                              {row.vehiclePlate || '-'}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.weightKg, true)}
                            </td>
                            <td
                              className={`border border-slate-300 px-1.5 py-1.5 text-right tabular-nums ${
                                row.distanceMissing ? 'bg-amber-50/80' : ''
                              }`}
                            >
                              {row.distanceMissing ? (
                                canEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => openEditTripModal(row)}
                                    className="text-[10px] font-bold text-amber-700 hover:underline whitespace-nowrap"
                                    title="คลิกเพื่อกรอกระยะทางขาเดียว"
                                  >
                                    ระบุ กม.
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-amber-700">0.00</span>
                                )
                              ) : (
                                formatNumber2(row.roundTripDistanceKm)
                              )}
                            </td>
                            <td
                              className={`border border-slate-300 px-1.5 py-1.5 text-right tabular-nums ${
                                row.waterTripFeeIsOverridden ? 'text-blue-700 font-semibold' : ''
                              }`}
                              title={
                                row.waterTripFeeIsOverridden
                                  ? 'กำหนดค่าเที่ยวเองรายเที่ยว'
                                  : 'คำนวณอัตโนมัติตามเรทแพ็ค'
                              }
                            >
                              {formatNumber2(row.waterTripFee, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.dishSoapTripFee, true)}
                            </td>
                            <td className="border border-slate-300 p-0.5 text-right">
                              {canEdit ? (
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={inlineVal}
                                  placeholder="-"
                                  onChange={(e) =>
                                    setSpecialDrafts((prev) => ({
                                      ...prev,
                                      [row.entryId]: e.target.value,
                                    }))
                                  }
                                  onBlur={(e) => void handleCommitInlineSpecial(row, e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      (e.target as HTMLInputElement).blur();
                                    }
                                  }}
                                  className="w-full px-1.5 py-1 text-right text-[11px] tabular-nums bg-transparent hover:bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500 rounded"
                                />
                              ) : (
                                <span className="px-1.5 tabular-nums">
                                  {formatNumber2(row.specialAmount, true)}
                                </span>
                              )}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.fuelCost, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                              {formatNumber2(row.miscCost, true)}
                            </td>
                            <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums font-medium">
                              {formatNumber3(row.avgCostPerPack, true)}
                            </td>
                            {canEdit && (
                              <td className="border border-slate-300 px-1 py-1 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditTripModal(row)}
                                    className="p-1 rounded hover:bg-slate-100 text-slate-600 hover:text-blue-700"
                                    title="แก้ไขรายละเอียดเที่ยวนี้"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestDeleteRow(row)}
                                    className="p-1 rounded hover:bg-red-50 text-slate-400 hover:text-red-600"
                                    title={row.sourceType === 'manual' ? 'ลบรายการ' : 'ซ่อนจากใบสรุป'}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}

                    {/* Summary Row: รวม */}
                    <tr className="bg-slate-50 font-bold text-slate-900">
                      <td colSpan={6} className="border border-slate-300 px-2 py-2 text-center">
                        รวม
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.qty350ml)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.qty600ml)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.qty1500ml)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.freebie600ml)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums bg-slate-100/80">
                        {formatNumber2(ledger.totals.totalWaterPacks)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.dishSoapCartons)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.fuelPriceSum)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-center">-</td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.weightKg)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.roundTripDistanceKm)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.waterTripFee)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {ledger.totals.dishSoapTripFee > 0
                          ? formatNumber2(ledger.totals.dishSoapTripFee)
                          : '-'}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {ledger.totals.specialAmount > 0
                          ? formatNumber2(ledger.totals.specialAmount)
                          : '-'}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.fuelCost)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums">
                        {formatNumber2(ledger.totals.miscCost)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums" />
                      {canEdit && <td className="border border-slate-300" />}
                    </tr>

                    {/* Average Row: ค่าเฉลี่ย */}
                    <tr className="bg-white text-slate-800">
                      <td
                        colSpan={6}
                        className="border border-slate-300 px-2 py-1.5 text-center font-bold"
                      >
                        ค่าเฉลี่ย
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.qty350ml, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.qty600ml, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.qty1500ml, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.freebie600ml, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums font-semibold">
                        {formatNumber2(ledger.averages.totalWaterPacks, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.dishSoapCartons, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.fuelPriceAvg, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-center" />
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.weightKg, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.roundTripDistanceKm, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.waterTripFee, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.dishSoapTripFee, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.specialAmount, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.fuelCost, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums">
                        {formatNumber2(ledger.averages.miscCost, true)}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right tabular-nums font-extrabold text-slate-900">
                        {formatNumber3(ledger.averages.avgCostPerPack, true)}
                      </td>
                      {canEdit && <td className="border border-slate-300" />}
                    </tr>

                    {/* Total Price Row */}
                    <tr className="bg-slate-50/70 font-bold text-slate-900">
                      <td colSpan={20} className="border border-slate-300 px-3 py-2 text-center text-xs">
                        Total Price (รายเดือน+ค่าน้ำมัน+ค่าทางด่วน) วันที่ {ledger.periodCodeLabel}
                      </td>
                      <td
                        colSpan={canEdit ? 3 : 2}
                        className="border border-slate-300 px-2.5 py-2 text-right tabular-nums text-xs font-extrabold"
                      >
                        {formatNumber2(ledger.totals.totalPriceBeforeIncentive)}
                      </td>
                    </tr>

                    {/* Incentive เพิ่มเติม Rows (shown on งวด 16-สิ้นเดือน and ทั้งเดือน) */}
                    {ledger.showIncentiveInPeriod && (
                      <>
                        <tr className="bg-white">
                          <td
                            colSpan={16}
                            rowSpan={2}
                            className="border border-slate-300 px-3 py-2 text-center align-middle text-sm font-extrabold text-slate-900"
                          >
                            Incentive เพิ่มเติม
                          </td>
                          <td className="border border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            Step 1
                          </td>
                          <td className="border border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            Step 2
                          </td>
                          <td className="border border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            Step 3
                          </td>
                          <td className="border border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            Step 4
                          </td>
                          <td
                            colSpan={canEdit ? 3 : 2}
                            className="border border-slate-300 px-2 py-1.5 text-center font-bold bg-slate-50"
                          >
                            รวมทั้งสิ้น
                          </td>
                        </tr>
                        <tr className="bg-white">
                          {steps4.map((st, sIdx) => (
                            <td
                              key={sIdx}
                              className={`border border-slate-300 px-1.5 py-2 text-right tabular-nums font-semibold ${
                                st && st.earnedAmount > 0 ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {st && st.earnedAmount > 0 ? formatNumber2(st.earnedAmount) : '-'}
                            </td>
                          ))}
                          <td className="border border-slate-300 px-2 py-2 text-right tabular-nums font-extrabold text-red-600 text-xs">
                            {formatNumber2(ledger.grandTotalWithIncentive)}
                          </td>
                          <td
                            colSpan={canEdit ? 2 : 1}
                            className="border border-slate-300 px-2 py-2 text-right tabular-nums font-bold text-slate-900"
                          >
                            {formatNumber3(ledger.grandAvgCostPerPack)}
                          </td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* Bottom Summary Block matching Image 3 */}
            {selectedDriver && (
              <div className="p-4 sm:p-5 border-t border-slate-200 bg-slate-50/40 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left: Incentive Rules & Live Qualification */}
                <div className="lg:col-span-7 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Award className="w-4 h-4 text-slate-700" />
                      <span>Incentive เพิ่มเติม</span>
                    </h3>
                    {!ledger.showIncentiveInPeriod && (
                      <span className="text-[11px] font-semibold text-slate-500">
                        คำนวณสะสมทั้งเดือน จ่ายรวมในงวด 16-สิ้นเดือน
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-800">
                    {ledger.incentiveResults.map((st) => {
                      const remainingTrips = Math.max(0, st.minMonthlyTrips - ledger.monthlyTripCount);
                      return (
                        <div
                          key={st.stepNumber}
                          className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-b-0"
                        >
                          <span>
                            - <strong>Step {st.stepNumber}</strong> {st.description} ได้เพิ่ม{' '}
                            <strong className="tabular-nums">
                              {st.bonusAmount.toLocaleString('en-US')}
                            </strong>{' '}
                            บาท
                          </span>
                          <span
                            className={`text-[11px] font-bold tabular-nums whitespace-nowrap ${
                              st.qualified ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {st.qualified
                              ? `ผ่านเกณฑ์ +${formatNumber2(st.earnedAmount)} ฿`
                              : st.requireZeroAbsence && ledger.monthlyAbsenceDays > 0
                                ? 'ไม่ผ่านเงื่อนไข (มีวันลา/ขาด)'
                                : `อีก ${remainingTrips} เที่ยว`}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Day-off summary list matching CompanyTripFeesView */}
                  <div className="pt-3 mt-3 border-t border-slate-200/80 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                        <Moon className="w-3.5 h-3.5 text-slate-700" />
                        <span>สรุปวันหยุด / ลางานประจำเดือน ({ledger.dayOffNotes.length} วัน)</span>
                      </h4>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={openAddDayOffModal}
                          className="text-[11px] font-bold text-slate-700 hover:text-slate-900 underline underline-offset-2"
                        >
                          + เพิ่มวันหยุด
                        </button>
                      )}
                    </div>
                    {ledger.dayOffNotes.length > 0 ? (
                      <div className="space-y-1 text-xs text-slate-700">
                        {ledger.dayOffNotes.map((item, idx) => (
                          <div
                            key={`${item.date}-${idx}`}
                            className="flex items-center justify-between gap-2 py-0.5 tabular-nums"
                          >
                            <span>
                              - วันที่ <strong>{formatDateShortSlash(item.date)}</strong> ·{' '}
                              {item.reason}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">
                        ไม่มีบันทึกวันหยุดในเดือนนี้ (กดปุ่ม &quot;เพิ่มวันหยุด&quot; หรือแก้ไขแถวเพื่อตั้งวันหยุดและไฮไลท์แถวสีดำ)
                      </p>
                    )}
                  </div>
                </div>

                {/* Right: Monthly Work Summary Table matching Image 3 */}
                <div className="lg:col-span-5">
                  <table className="w-full border-collapse text-xs bg-white">
                    <thead>
                      <tr>
                        <th
                          colSpan={3}
                          className="border border-slate-800 px-3 py-2 text-center font-extrabold text-slate-900 bg-slate-50"
                        >
                          *** ข้อมูลการทำงานของงวดวันที่ {ledger.fullMonthLabel} ***
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="border border-slate-800 px-3 py-2 text-slate-800">
                          จำนวนการลางาน/ขาดงาน/วันหยุด
                        </td>
                        <td className="border border-slate-800 px-2 py-1 text-center w-28">
                          {canEdit ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={absenceDraft}
                              onChange={(e) => setAbsenceDraft(e.target.value)}
                              onBlur={(e) => void handleCommitAbsenceDays(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                              }}
                              className="w-full text-center font-bold tabular-nums text-slate-900 bg-slate-50 hover:bg-blue-50/50 focus:bg-white border border-slate-200 focus:border-blue-500 rounded-lg py-1 focus:outline-none"
                            />
                          ) : (
                            <span className="font-bold tabular-nums">{ledger.monthlyAbsenceDays}</span>
                          )}
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center w-16 text-slate-700">
                          วัน
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-800 px-3 py-2 text-slate-800">
                          จำนวนรอบที่ทำได้
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center font-bold tabular-nums text-slate-900">
                          {ledger.monthlyTripCount}
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center text-slate-700">
                          เที่ยว
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-800 px-3 py-2 text-slate-800">
                          จำนวนแพ็คทั้งหมด
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center font-bold tabular-nums text-slate-900">
                          {formatNumber2(ledger.monthlyTotalPacks)}
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center text-slate-700">
                          แพ็ค
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-slate-800 px-3 py-2 text-slate-800 font-semibold">
                          ค่าเที่ยวทั้งหมด
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center font-extrabold tabular-nums text-slate-900">
                          {formatNumber2(ledger.monthlyTotalTripFeesWithIncentive)}
                        </td>
                        <td className="border border-slate-800 px-3 py-2 text-center text-slate-700">
                          บาท
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        /* ==================================================================== */
        /* TAB 2: CRITERIA SETTINGS & DAILY FUEL PRICES                         */
        /* ==================================================================== */
        <div className="space-y-4">
          {/* Save Criteria Bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                ตั้งค่าเกณฑ์การคำนวณค่าเที่ยวรถร่วม
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                ปรับเปลี่ยนเรทตามแพ็ค น้ำยาล้างจาน ค่าน้ำมัน เบ็ดเตล็ด และเงื่อนไข Incentive Step 1-4 ได้อิสระ
              </p>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleResetDefaultConfig}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>คืนค่าเริ่มต้น</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  disabled={isSavingConfig}
                  className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {isSavingConfig ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>บันทึกเกณฑ์ทั้งหมด</span>
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Section 1: 3-Tier Pack Rates */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900">
                    1. เรทค่าเที่ยวตามจำนวนแพ็ค (น้ำดื่ม)
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    ระบบจะจับคู่เรทตามจำนวนแพ็คจริงของแต่ละเที่ยว (และสามารถแก้ไขเฉพาะเที่ยวได้)
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={addTier}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>เพิ่มเรท</span>
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {draftConfig.packRateTiers.map((tier, idx) => (
                  <div
                    key={tier.id || idx}
                    className="grid grid-cols-12 gap-2 items-end bg-slate-50/70 p-2.5 rounded-xl border border-slate-200/70"
                  >
                    <div className="col-span-4">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        จำนวนแพ็คสูงสุด (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={1}
                        disabled={!canEdit}
                        value={tier.packThreshold}
                        onChange={(e) =>
                          updateTier(idx, {
                            packThreshold: Math.max(1, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                      />
                    </div>
                    <div className="col-span-4">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        ค่าเที่ยว (บาท)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        disabled={!canEdit}
                        value={tier.feeAmount}
                        onChange={(e) =>
                          updateTier(idx, {
                            feeAmount: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        ชื่อเรท
                      </label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={tier.label}
                        onChange={(e) => updateTier(idx, { label: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      {canEdit && draftConfig.packRateTiers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeTier(idx)}
                          className="h-9 w-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center"
                          title="ลบเรทนี้"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Section 2: Dish Soap, Fuel, Misc, Weights */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  2. เกณฑ์น้ำยาล้างจาน ค่าน้ำมัน และเบ็ดเตล็ด
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ระยะทางไป-กลับ = ระยะทางขาเดียวลูกค้า × 2 · ค่าน้ำมัน = (ระยะไป-กลับ ÷ กม./ลิตร) × ราคาน้ำมันวันนั้น
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ค่าเที่ยวน้ำยาล้างจาน (บาท/ลัง)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={!canEdit}
                    value={draftConfig.dishSoapRatePerCarton}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        dishSoapRatePerCarton: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    เกณฑ์น้ำมัน (กม. / ลิตร)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.1"
                    disabled={!canEdit}
                    value={draftConfig.fuelConsumptionKmPerLiter}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        fuelConsumptionKmPerLiter: Math.max(0.1, Number(e.target.value) || 10),
                      }))
                    }
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ค่าใช้จ่ายเบ็ดเตล็ด (บาท / กม.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={!canEdit}
                    value={draftConfig.miscCostPerKm}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        miscCostPerKm: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ราคาน้ำมันสำรอง (บาท/ลิตร)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    disabled={!canEdit}
                    value={draftConfig.fallbackFuelPrice}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        fallbackFuelPrice: Math.max(1, Number(e.target.value) || 36.69),
                      }))
                    }
                    className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold tabular-nums text-slate-900"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="text-[11px] font-bold text-slate-600 mb-2">
                  น้ำหนักมาตรฐานต่อแพ็ค (กก.) สำหรับคำนวณคอลัมน์ "น้ำหนัก"
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">350 ml.</label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      disabled={!canEdit}
                      value={draftConfig.weight350mlKg}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          weight350mlKg: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">600 ml. / แถม</label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      disabled={!canEdit}
                      value={draftConfig.weight600mlKg}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          weight600mlKg: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">1500 ml.</label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      disabled={!canEdit}
                      value={draftConfig.weight1500mlKg}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          weight1500mlKg: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">น้ำยาล้างจาน</label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      disabled={!canEdit}
                      value={draftConfig.weightDishSoapKg}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          weightDishSoapKg: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Incentive Steps 1-4 */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  3. เกณฑ์ Incentive เพิ่มเติม (สะสมทั้งเดือน จ่ายรวมงวดหลัง)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ปรับจำนวนเที่ยวขั้นต่ำ ยอดโบนัส เงื่อนไขไม่ขาดไม่ลา และคำอธิบายที่แสดงท้ายใบสรุปได้ทั้งหมด
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={addIncentiveStep}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่ม Step</span>
                </button>
              )}
            </div>

            <div className="space-y-2">
              {draftConfig.incentiveSteps.map((step, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end bg-slate-50/70 p-3 rounded-xl border border-slate-200/70"
                >
                  <div className="md:col-span-1">
                    <div className="text-[10px] font-bold text-slate-500 mb-1">ขั้น</div>
                    <div className="h-9 px-2 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-xs font-extrabold text-slate-800">
                      Step {step.stepNumber}
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      เที่ยวขั้นต่ำ/เดือน
                    </label>
                    <input
                      type="number"
                      min={1}
                      disabled={!canEdit}
                      value={step.minMonthlyTrips}
                      onChange={(e) =>
                        updateIncentiveStep(idx, {
                          minMonthlyTrips: Math.max(1, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      ได้เพิ่ม (บาท)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      disabled={!canEdit}
                      value={step.bonusAmount}
                      onChange={(e) =>
                        updateIncentiveStep(idx, {
                          bonusAmount: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      ข้อความเงื่อนไขบนใบสรุป
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={step.description}
                      onChange={(e) => updateIncentiveStep(idx, { description: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center h-9">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={step.requireZeroAbsence}
                        onChange={(e) =>
                          updateIncentiveStep(idx, { requireZeroAbsence: e.target.checked })
                        }
                        className="w-4 h-4 rounded border-slate-300 text-slate-900"
                      />
                      <span className="font-semibold">ต้องไม่ขาดไม่ลา</span>
                    </label>
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    {canEdit && draftConfig.incentiveSteps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeIncentiveStep(idx)}
                        className="h-9 w-8 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center"
                        title="ลบ Step นี้"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Section 4: Daily PTT Diesel Prices (shared table with company_trip_fees) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <Fuel className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900">
                    4. ราคาน้ำมันดีเซล ปตท. รายวัน (ใช้ร่วมกับระบบค่าเที่ยวรถบริษัท)
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    ระบบจะดึงราคาน้ำมันของวันที่วิ่งงานมาคำนวณค่าน้ำมันอัตโนมัติ (หากวันนั้นไม่ได้บันทึกจะใช้ราคาล่าสุดก่อนหน้า)
                  </p>
                </div>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void handleAutoFetchPttDiesel()}
                  disabled={isFetchingFuel}
                  className="h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {isFetchingFuel ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Fuel className="w-3.5 h-3.5" />
                  )}
                  <span>ดึงราคาดีเซล ปตท. วันนี้</span>
                </button>
              )}
            </div>

            {canEdit && (
              <form
                onSubmit={(e) => void handleSaveManualFuelPrice(e)}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3 rounded-xl border border-slate-200/80"
              >
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    วันที่
                  </label>
                  <input
                    type="date"
                    value={newFuelDate}
                    onChange={(e) => setNewFuelDate(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold tabular-nums"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    ราคาน้ำมันดีเซล (บาท/ลิตร)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    placeholder="เช่น 39.39 หรือ 42.59"
                    value={newFuelPrice}
                    onChange={(e) => setNewFuelPrice(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-bold tabular-nums"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={isSavingFuel}
                    className="w-full h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {isSavingFuel ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึกราคา</span>
                  </button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold">วันที่</th>
                    <th className="px-3 py-2 text-right font-bold">ราคาดีเซล (บาท/ลิตร)</th>
                    <th className="px-3 py-2 text-left font-bold">แหล่งข้อมูล</th>
                    <th className="px-3 py-2 text-left font-bold">อัปเดตโดย</th>
                    {canEdit && <th className="px-3 py-2 text-center font-bold w-16">ลบ</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fuelPrices.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 5 : 4}
                        className="px-4 py-8 text-center text-slate-500"
                      >
                        ยังไม่มีประวัติราคาน้ำมันรายวัน กดปุ่ม "ดึงราคาดีเซล ปตท. วันนี้" หรือกรอกเพิ่มด้านบน
                      </td>
                    </tr>
                  ) : (
                    fuelPrices.slice(0, 45).map((f) => (
                      <tr key={f.priceDate} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2 font-semibold tabular-nums text-slate-800">
                          {formatDateShortSlash(f.priceDate)}
                        </td>
                        <td className="px-3 py-2 text-right font-extrabold tabular-nums text-slate-900">
                          {formatNumber2(f.pricePerLiter)}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{f.source || f.fuelType}</td>
                        <td className="px-3 py-2 text-slate-500">{f.updatedBy || '-'}</td>
                        {canEdit && (
                          <td className="px-3 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => requestDeleteFuelPrice(f.priceDate)}
                              className="p-1 rounded hover:bg-red-50 text-slate-400 hover:text-red-600"
                              title="ลบราคาน้ำมันวันนี้"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: ADD / EDIT PARTNER TRIP ROW                                   */}
      {/* ==================================================================== */}
      {rowModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  {rowModal.isDayOff
                    ? rowModal.mode === 'create'
                      ? 'เพิ่มวันหยุด / ลางานรถร่วม'
                      : 'แก้ไขวันหยุด / ลางานรถร่วม'
                    : rowModal.mode === 'create'
                      ? 'เพิ่มรายการวิ่งงานรถร่วม'
                      : 'แก้ไขรายการวิ่งงานรถร่วม'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {selectedDriver?.driverName}
                  {selectedDriver?.vehiclePlate ? ` · ทะเบียน ${selectedDriver.vehiclePlate}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRowModal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveRowModal(e)}
              className="p-5 overflow-y-auto space-y-4 text-xs"
            >
              {/* Day Off Black-Highlight Toggle (matching CompanyTripFeesView) */}
              <div
                className={`rounded-xl p-3.5 border transition ${
                  rowModal.isDayOff
                    ? 'bg-zinc-950 text-white border-zinc-800'
                    : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <Moon
                      className={`w-4 h-4 shrink-0 ${
                        rowModal.isDayOff ? 'text-amber-400' : 'text-slate-500'
                      }`}
                    />
                    <div>
                      <div className="font-extrabold">
                        ตั้งเป็นวันหยุด / ลางาน (ไฮไลท์แถวสีดำทั้งแถว)
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          rowModal.isDayOff ? 'text-zinc-300' : 'text-slate-500'
                        }`}
                      >
                        แถวนี้จะแสดงพื้นหลังสีดำตัวอักษรสีขาว ไม่นับรวมในจำนวนเที่ยว/ค่าเฉลี่ย และนับเป็นวันลา/หยุดอัตโนมัติ
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={rowModal.isDayOff}
                    onChange={(e) =>
                      setRowModal((prev) =>
                        prev
                          ? {
                              ...prev,
                              isDayOff: e.target.checked,
                              dayOffReason:
                                e.target.checked && !prev.dayOffReason
                                  ? 'ลาป่วย'
                                  : prev.dayOffReason,
                            }
                          : prev
                      )
                    }
                    className="w-5 h-5 rounded accent-amber-500 shrink-0"
                  />
                </label>

                {rowModal.isDayOff && (
                  <div className="mt-3 pt-3 border-t border-zinc-800 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-zinc-300 mb-1">
                          วันที่หยุด *
                        </label>
                        <input
                          type="date"
                          required
                          value={rowModal.tripDate}
                          onChange={(e) => setRowModal({ ...rowModal, tripDate: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-lg bg-zinc-900 border border-zinc-700 text-white tabular-nums font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-zinc-300 mb-1">
                          ทะเบียนรถ
                        </label>
                        <input
                          type="text"
                          value={rowModal.vehiclePlate}
                          onChange={(e) =>
                            setRowModal({ ...rowModal, vehiclePlate: e.target.value })
                          }
                          className="w-full h-9 px-2.5 rounded-lg bg-zinc-900 border border-zinc-700 text-white"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {DAY_OFF_QUICK_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() =>
                            setRowModal((prev) =>
                              prev ? { ...prev, dayOffReason: reason } : prev
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                            rowModal.dayOffReason === reason
                              ? 'bg-amber-400 text-zinc-950'
                              : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={rowModal.dayOffReason}
                      onChange={(e) =>
                        setRowModal((prev) =>
                          prev ? { ...prev, dayOffReason: e.target.value } : prev
                        )
                      }
                      placeholder="ระบุเหตุผลการหยุดงาน เช่น ลาป่วย, ลากิจ, วันหยุดประจำสัปดาห์..."
                      className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white placeholder-zinc-400"
                    />
                  </div>
                )}
              </div>

              {!rowModal.isDayOff && (
                <>
              {/* Quick Customer Picker */}
              <div className="bg-slate-50 rounded-xl border border-slate-200/80 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-500" />
                    <span>ดึงข้อมูลลูกค้าจากฐานข้อมูล (รหัส · สถานที่ · ระยะทาง)</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={customerSearchTerm}
                    onChange={(e) => setCustomerSearchTerm(e.target.value)}
                    placeholder="พิมพ์ค้นหาชื่อลูกค้า / รหัสลูกค้า..."
                    className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs"
                  />
                  <select
                    value={rowModal.selectedCustomerId}
                    onChange={(e) => handleSelectCustomerInModal(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800"
                  >
                    <option value="">-- เลือกลูกค้าเพื่อเติมข้อมูลอัตโนมัติ --</option>
                    {filteredCustomerOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerCode ? `[${c.customerCode}] ` : ''}
                        {c.name}
                        {typeof c.oneWayDistanceKm === 'number'
                          ? ` (${c.oneWayDistanceKm} กม. ขาเดียว)`
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row Identity Fields */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    วันที่วิ่งงาน *
                  </label>
                  <input
                    type="date"
                    required
                    value={rowModal.tripDate}
                    onChange={(e) => setRowModal({ ...rowModal, tripDate: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 tabular-nums font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    รหัสลูกค้า
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น พส0101"
                    value={rowModal.customerCode}
                    onChange={(e) => setRowModal({ ...rowModal, customerCode: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    เลขที่บิล
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น SO6907719"
                    value={rowModal.billNumber}
                    onChange={(e) => setRowModal({ ...rowModal, billNumber: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ทะเบียนรถ
                  </label>
                  <input
                    type="text"
                    value={rowModal.vehiclePlate}
                    onChange={(e) => setRowModal({ ...rowModal, vehiclePlate: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ชื่อลูกค้า *
                  </label>
                  <input
                    type="text"
                    required
                    value={rowModal.customerName}
                    onChange={(e) => setRowModal({ ...rowModal, customerName: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 font-semibold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    สถานที่ / เขต
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น ประเวศ, บางเมือง, คลองเตย"
                    value={rowModal.locationArea}
                    onChange={(e) => setRowModal({ ...rowModal, locationArea: e.target.value })}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200"
                  />
                </div>
              </div>

              {/* Quantities */}
              <div className="border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-extrabold text-slate-700">
                    จำนวนสินค้าในเที่ยวนี้
                  </span>
                  {rowModalPreview && (
                    <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                      รวมน้ำดื่ม {formatNumber2(rowModalPreview.totalPacks)} แพ็ค · น้ำหนัก{' '}
                      {formatNumber2(rowModalPreview.weightKg)} กก.
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      350 ml. (แพ็ค)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={rowModal.qty350ml}
                      onChange={(e) => setRowModal({ ...rowModal, qty350ml: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-right tabular-nums font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      600 ml. (แพ็ค)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={rowModal.qty600ml}
                      onChange={(e) => setRowModal({ ...rowModal, qty600ml: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-right tabular-nums font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      1500 ml. (แพ็ค)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={rowModal.qty1500ml}
                      onChange={(e) => setRowModal({ ...rowModal, qty1500ml: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-right tabular-nums font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      แถม 600ml. (แพ็ค)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={rowModal.freebie600ml}
                      onChange={(e) => setRowModal({ ...rowModal, freebie600ml: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-right tabular-nums font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 mb-1">
                      น้ำยาล้างจาน (ลัง)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={rowModal.dishSoapCartons}
                      onChange={(e) =>
                        setRowModal({ ...rowModal, dishSoapCartons: e.target.value })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 text-right tabular-nums font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* Distance & Trip Fee Overrides */}
              <div className="border-t border-slate-100 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-700">
                    ระยะทางขาเดียว (กม.) — ระบบคูณ 2 ไป-กลับอัตโนมัติ
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      placeholder="เช่น 28"
                      value={rowModal.oneWayDistanceKm}
                      onChange={(e) =>
                        setRowModal({
                          ...rowModal,
                          oneWayDistanceKm: e.target.value,
                          roundTripDistanceOverride: '',
                        })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-right tabular-nums font-bold"
                    />
                    <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap tabular-nums">
                      ไป-กลับ = {formatNumber2(rowModalPreview?.roundTripKm || 0)} กม.
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rowModal.saveToCustomerDirectory}
                      onChange={(e) =>
                        setRowModal({ ...rowModal, saveToCustomerDirectory: e.target.checked })
                      }
                      className="w-3.5 h-3.5 rounded border-slate-300"
                    />
                    <span>บันทึกระยะทาง / รหัส / สถานที่ กลับไปที่ข้อมูลลูกค้าด้วย</span>
                  </label>
                </div>

                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-700">
                    ค่าเที่ยว (น้ำดื่ม) — เลือกเรทหรือกรอกเอง
                  </label>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setRowModal({
                          ...rowModal,
                          waterTripFeeMode: 'auto',
                          waterTripFeeCustom: '',
                        })
                      }
                      className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border ${
                        rowModal.waterTripFeeMode === 'auto'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      อัตโนมัติ ({formatNumber2(rowModalPreview?.autoWaterFee || 0)})
                    </button>
                    {config.packRateTiers.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() =>
                          setRowModal({
                            ...rowModal,
                            waterTripFeeMode: 'custom',
                            waterTripFeeCustom: String(tier.feeAmount),
                          })
                        }
                        className={`px-2 py-1 rounded-lg text-[10.5px] font-bold border ${
                          rowModal.waterTripFeeMode === 'custom' &&
                          Number(rowModal.waterTripFeeCustom) === tier.feeAmount
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {tier.packThreshold} = {tier.feeAmount}
                      </button>
                    ))}
                  </div>
                  {rowModal.waterTripFeeMode === 'custom' && (
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="ระบุค่าเที่ยว (บาท)"
                      value={rowModal.waterTripFeeCustom}
                      onChange={(e) =>
                        setRowModal({ ...rowModal, waterTripFeeCustom: e.target.value })
                      }
                      className="w-full h-9 px-3 rounded-lg border border-blue-300 text-right tabular-nums font-bold"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    พิเศษ (บาท)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="0.00"
                    value={rowModal.specialAmount}
                    onChange={(e) => setRowModal({ ...rowModal, specialAmount: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-right tabular-nums font-bold"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ค่าเที่ยวน้ำยาล้างจาน (เว้นว่าง = คำนวณอัตโนมัติ {config.dishSoapRatePerCarton} ฿/ลัง)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder={`อัตโนมัติ (${formatNumber2(rowModalPreview?.soapFee || 0)})`}
                    value={rowModal.dishSoapFeeOverride}
                    onChange={(e) =>
                      setRowModal({ ...rowModal, dishSoapFeeOverride: e.target.value })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 text-right tabular-nums"
                  />
                </div>
              </div>

              {/* Live Calculation Summary Bar */}
              {rowModalPreview && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500">ค่าน้ำมัน ({formatNumber2(rowModalPreview.fuelPrice)} ฿/ล.)</div>
                    <div className="text-xs font-extrabold text-slate-900">
                      {formatNumber2(rowModalPreview.fuelCost)} ฿
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">เบ็ดเตล็ด ({config.miscCostPerKm} ฿/กม.)</div>
                    <div className="text-xs font-extrabold text-slate-900">
                      {formatNumber2(rowModalPreview.miscCost)} ฿
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">รวมต้นทุนเที่ยวนี้</div>
                    <div className="text-xs font-extrabold text-slate-900">
                      {formatNumber2(rowModalPreview.totalCost)} ฿
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">ค่าขนส่งเฉลี่ย</div>
                    <div className="text-xs font-extrabold text-blue-700">
                      {formatNumber3(rowModalPreview.avgPerPack)} ฿/แพ็ค
                    </div>
                  </div>
                </div>
              )}
                </>
              )}

              {/* Modal Footer */}
              <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {rowModal.sourceType === 'order' && rowModal.hasExistingOverride && (
                    <button
                      type="button"
                      onClick={() => void handleResetOrderRowToAuto()}
                      disabled={isSavingRow}
                      className="h-9 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>คืนค่าอัตโนมัติจากออเดอร์</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setRowModal(null)}
                    className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingRow}
                    className="h-9 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {isSavingRow ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึกรายการ</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* IN-APP CONFIRM DIALOG (replaces window.confirm)                      */}
      {/* ==================================================================== */}
      {confirmState && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">{confirmState.title}</h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                {confirmState.message}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="h-9 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void confirmState.onConfirm()}
                className={`h-9 px-4 rounded-xl text-white text-xs font-bold ${
                  confirmState.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
