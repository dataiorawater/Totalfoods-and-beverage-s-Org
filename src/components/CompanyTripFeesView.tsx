import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  Edit3,
  FileSpreadsheet,
  Fuel,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Sliders,
  Trash2,
  Truck,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  CompanyTripCalculatedRow,
  CompanyTripClosing100Tier,
  CompanyTripDayOverride,
  CompanyTripFeeConfig,
  CompanyTripJobFilter,
  CompanyTripPersonRole,
  DailyFuelPriceRecord,
  DriverDailyExpenseLogRecord,
  FleetVehicle,
  OnlineDeliveryPodRecord,
  Order,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
} from '../types';
import { hasPermission } from '../services/permissions';
import {
  fetchAllDeliveryPlansFromSheet,
  fetchDriverDailyExpenseLogsFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  loadLocalDriverDailyExpenseLogs,
  loadLocalOnlineDeliveryPods,
  mergeDriverDailyExpenseLogs,
  mergeOnlineDeliveryPods,
  resolveDomainSpreadsheetId,
  saveLocalDriverDailyExpenseLogs,
  saveLocalOnlineDeliveryPods,
} from '../services/googleSheets';
import {
  COMPANY_TRIP_FEES_SUPABASE_SQL,
  DEFAULT_COMPANY_TRIP_FEE_CONFIG,
  buildCompanyTripOverrideId,
  deleteCompanyTripDayOverride,
  deleteDailyFuelPriceRecord,
  fetchTodayPttFuelPrice,
  loadCompanyTripFeeBundle,
  loadLocalCompanyTripDayOverrides,
  loadLocalCompanyTripFeeConfig,
  loadLocalDailyFuelPrices,
  persistCompanyTripFeeConfig,
  upsertCompanyTripDayOverride,
  upsertDailyFuelPriceRecord,
} from '../services/companyTripFeeService';
import {
  buildCompanyTravelerDirectory,
  calculateCompanyTripLedger,
  calculatePreOrderTripAllowance,
  formatDateDDMMYYYY,
  formatThaiInt,
  formatThaiNumeric,
} from '../utils/companyTripFeeCalculator';
import {
  exportCompanyTripFeesToExcel,
  printCompanyTripFees,
} from '../utils/companyTripFeeExport';
import type { OnlineOrderRawRow } from '../utils/onlineOrderCsv';
import { getTodayBangkokIso } from '../utils/commonHelpers';

interface CompanyTripFeesViewProps {
  currentUser: StaffUser;
  roleList: RoleDefinition[];
  fleetVehicles: FleetVehicle[];
  staffList: StaffUser[];
  orders: Order[];
  sheetsConfig: SheetsConfig;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type ActiveSubTab = 'ledger' | 'settings';
type PersonViewMode = 'driver' | 'helper' | 'all_drivers';

type PeriodCycleType = 'week1' | 'week2' | 'custom';

function shiftYearMonth(y: number, m: number, deltaMonths: number): { y: number; m: number } {
  const zeroBased = y * 12 + (m - 1) + deltaMonths;
  const newY = Math.floor(zeroBased / 12);
  const newM = ((zeroBased % 12) + 12) % 12 + 1;
  return { y: newY, m: newM };
}

function getMonthRangeDefaults(todayIso: string): { start: string; end: string } {
  const [y, m, d] = todayIso.split('-').map(Number);
  if (!y || !m || !d) return { start: todayIso, end: todayIso };
  const pad = (n: number) => String(n).padStart(2, '0');
  // วิคที่ 2: วันที่ 11 - 25 ของเดือนปัจจุบัน
  if (d >= 11 && d <= 25) {
    return { start: `${y}-${pad(m)}-11`, end: `${y}-${pad(m)}-25` };
  }
  // วิคที่ 1: วันที่ 26 ของเดือนก่อนหน้า ถึง วันที่ 10 ของเดือนปัจจุบัน
  if (d <= 10) {
    const prev = shiftYearMonth(y, m, -1);
    return { start: `${prev.y}-${pad(prev.m)}-26`, end: `${y}-${pad(m)}-10` };
  }
  // วันที่ 26 ขึ้นไป: วิคที่ 1 รอบใหม่ (26 เดือนนี้ ถึง 10 เดือนถัดไป)
  const next = shiftYearMonth(y, m, 1);
  return { start: `${y}-${pad(m)}-26`, end: `${next.y}-${pad(next.m)}-10` };
}

function detectPeriodCycle(startIso: string, endIso: string): PeriodCycleType {
  const sm = startIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const em = endIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!sm || !em) return 'custom';
  const sy = Number(sm[1]);
  const sMonth = Number(sm[2]);
  const sd = Number(sm[3]);
  const ey = Number(em[1]);
  const eMonth = Number(em[2]);
  const ed = Number(em[3]);

  if (sd === 11 && ed === 25 && sy === ey && sMonth === eMonth) {
    return 'week2';
  }
  if (sd === 26 && ed === 10) {
    const expectedEnd = shiftYearMonth(sy, sMonth, 1);
    if (expectedEnd.y === ey && expectedEnd.m === eMonth) {
      return 'week1';
    }
  }
  return 'custom';
}

function buildAutoPeriodLabel(startIso: string, endIso: string): string {
  const cycle = detectPeriodCycle(startIso, endIso);
  const rangeStr = `${formatDateDDMMYYYY(startIso)} - ${formatDateDDMMYYYY(endIso)}`;
  if (cycle === 'week1') return `วิคที่ 1 วันที่ ${rangeStr}`;
  if (cycle === 'week2') return `วิคที่ 2 วันที่ ${rangeStr}`;
  return `วันที่ ${rangeStr}`;
}

function shiftDaysIso(baseIso: string, deltaDays: number): string {
  const dt = new Date(`${baseIso}T00:00:00Z`);
  if (isNaN(dt.getTime())) return baseIso;
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DAY_OFF_QUICK_REASONS = [
  'ลาป่วย',
  'ลากิจ',
  'พักร้อน',
  'วันหยุดประจำสัปดาห์',
  'รถเข้าซ่อมบำรุง',
];

export const CompanyTripFeesView: React.FC<CompanyTripFeesViewProps> = ({
  currentUser,
  roleList,
  fleetVehicles,
  staffList,
  orders,
  sheetsConfig,
  onShowToast,
}) => {
  const canEdit = useMemo(
    () => hasPermission(currentUser, 'company_trip_fees:edit', roleList),
    [currentUser, roleList]
  );

  const todayIso = useMemo(() => getTodayBangkokIso(), []);
  const initialRange = useMemo(() => getMonthRangeDefaults(todayIso), [todayIso]);

  const [activeSubTab, setActiveSubTab] = useState<ActiveSubTab>('ledger');
  const [startDate, setStartDate] = useState<string>(initialRange.start);
  const [endDate, setEndDate] = useState<string>(initialRange.end);
  const [periodLabel, setPeriodLabel] = useState<string>(() =>
    buildAutoPeriodLabel(initialRange.start, initialRange.end)
  );
  const [personMode, setPersonMode] = useState<PersonViewMode>('all_drivers');
  const [selectedPersonName, setSelectedPersonName] = useState<string>('');
  const [jobFilter, setJobFilter] = useState<CompanyTripJobFilter>('all');
  const [extraFooterNote, setExtraFooterNote] = useState<string>('');

  // Persisted Trip Fee Config, Fuel Prices, Overrides
  const [config, setConfig] = useState<CompanyTripFeeConfig>(() => loadLocalCompanyTripFeeConfig());
  const [draftConfig, setDraftConfig] = useState<CompanyTripFeeConfig>(() =>
    loadLocalCompanyTripFeeConfig()
  );
  const [fuelPrices, setFuelPrices] = useState<DailyFuelPriceRecord[]>(() =>
    loadLocalDailyFuelPrices()
  );
  const [overrides, setOverrides] = useState<CompanyTripDayOverride[]>(() =>
    loadLocalCompanyTripDayOverrides()
  );
  const [missingTables, setMissingTables] = useState<boolean>(false);
  const [sqlCopied, setSqlCopied] = useState<boolean>(false);

  // Operational source datasets from existing system
  const [planRows, setPlanRows] = useState<OnlineOrderRawRow[]>([]);
  const [podRecords, setPodRecords] = useState<OnlineDeliveryPodRecord[]>(() =>
    loadLocalOnlineDeliveryPods()
  );
  const [expenseLogs, setExpenseLogs] = useState<DriverDailyExpenseLogRecord[]>(() =>
    loadLocalDriverDailyExpenseLogs()
  );

  // Loading & Action states
  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);
  const [isFetchingFuel, setIsFetchingFuel] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);

  // Manual fuel price entry form state
  const [fuelDateInput, setFuelDateInput] = useState<string>(todayIso);
  const [fuelPriceInput, setFuelPriceInput] = useState<string>('');
  const [fuelTypeInput, setFuelTypeInput] = useState<string>('ดีเซล (ปตท.)');

  // Row edit / Day-off modal state
  const [editingRow, setEditingRow] = useState<CompanyTripCalculatedRow | null>(null);
  const [isAddingDayOffModal, setIsAddingDayOffModal] = useState<boolean>(false);
  const [modalForm, setModalForm] = useState<{
    tripDate: string;
    personName: string;
    personRole: CompanyTripPersonRole;
    isDayOff: boolean;
    dayOffReason: string;
    note: string;
    manualRounds: string;
    manualVehiclePlate: string;
    manualLocation: string;
    manualStopCount: string;
    manualStartMileage: string;
    manualEndMileage: string;
    manualTollFee: string;
    manualParkingFee: string;
    manualAllowanceFee: string;
    manualPreOrderTrips: string;
    manualAcceptedPacks: string;
    manualDeliveredPacks: string;
    helperMode: 'auto' | 'yes' | 'no';
    helperNameOverride: string;
  } | null>(null);
  const [isSavingModal, setIsSavingModal] = useState<boolean>(false);

  const onlineOpsSpreadsheetId = useMemo(
    () => resolveDomainSpreadsheetId(sheetsConfig, 'onlineOps'),
    [sheetsConfig]
  );

  const handleFetchTodayFuelPrice = useCallback(
    async (force = false, silent = false) => {
      setIsFetchingFuel(true);
      try {
        const res = await fetchTodayPttFuelPrice(force);
        if (!res.success || !res.price || !res.date) {
          if (!silent) {
            onShowToast?.(
              'error',
              'ดึงราคาน้ำมันไม่สำเร็จ',
              res.error || 'ไม่สามารถเชื่อมต่อข้อมูลราคาน้ำมัน ปตท. ได้ในขณะนี้'
            );
          }
          return;
        }

        // Do not overwrite an existing manual override for today unless force=true
        const existingToday = loadLocalDailyFuelPrices().find((f) => f.priceDate === res.date);
        if (existingToday?.isManualOverride && !force) {
          return;
        }

        const saved = await upsertDailyFuelPriceRecord(
          {
            priceDate: res.date,
            fuelType: res.fuelType || 'ดีเซล (ปตท.)',
            pricePerLiter: res.price,
            source: res.source || 'ปตท. (PTT Retail Oil Price)',
            isManualOverride: false,
            updatedAt: new Date().toISOString(),
          },
          currentUser.name || currentUser.email
        );

        if (saved.missingTables) setMissingTables(true);
        setFuelPrices(loadLocalDailyFuelPrices());

        if (!silent) {
          onShowToast?.(
            'success',
            'อัปเดตราคาน้ำมันดีเซล ปตท. แล้ว',
            `วันที่ ${formatDateDDMMYYYY(saved.record.priceDate)}: ${saved.record.pricePerLiter.toFixed(2)} บาท/ลิตร`
          );
        }
      } finally {
        setIsFetchingFuel(false);
      }
    },
    [currentUser.name, currentUser.email, onShowToast]
  );

  const loadAllSourceData = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoadingData(true);
      try {
        const [bundle, remotePlans, remotePods, remoteExpenses] = await Promise.all([
          loadCompanyTripFeeBundle(),
          fetchAllDeliveryPlansFromSheet(onlineOpsSpreadsheetId, { includeAllHistory: true }).catch(() => []),
          fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId, { includeAllHistory: true }).catch(() => null),
          fetchDriverDailyExpenseLogsFromSheet(onlineOpsSpreadsheetId, { includeAllHistory: true }).catch(() => null),
        ]);

        setConfig(bundle.config);
        setDraftConfig(bundle.config);
        setFuelPrices(bundle.fuelPrices);
        setOverrides(bundle.overrides);
        setMissingTables(bundle.missingTables);

        setPlanRows(remotePlans);

        const mergedPods = mergeOnlineDeliveryPods(
          remotePods ?? [],
          loadLocalOnlineDeliveryPods(),
          { remoteAuthoritative: remotePods !== null }
        );
        setPodRecords(mergedPods);
        saveLocalOnlineDeliveryPods(mergedPods);

        const mergedExpenses = mergeDriverDailyExpenseLogs(
          remoteExpenses ?? [],
          loadLocalDriverDailyExpenseLogs(),
          { remoteAuthoritative: remoteExpenses !== null }
        );
        setExpenseLogs(mergedExpenses);
        saveLocalDriverDailyExpenseLogs(mergedExpenses);

        // Auto-fetch today's PTT diesel price if not yet stored for today
        const hasTodayFuel = bundle.fuelPrices.some((f) => f.priceDate === todayIso);
        if (!hasTodayFuel) {
          void handleFetchTodayFuelPrice(false, true);
        }
      } catch (err: any) {
        if (!silent) {
          onShowToast?.(
            'error',
            'โหลดข้อมูลไม่สมบูรณ์',
            err?.message || 'ไม่สามารถดึงข้อมูลบางส่วนได้'
          );
        }
      } finally {
        if (!silent) setIsLoadingData(false);
      }
    },
    [onlineOpsSpreadsheetId, todayIso, handleFetchTodayFuelPrice, onShowToast]
  );

  useEffect(() => {
    void loadAllSourceData(false);
  }, [loadAllSourceData]);

  // Directory of company drivers & helpers
  const travelerDirectory = useMemo(
    () =>
      buildCompanyTravelerDirectory({
        fleetVehicles,
        staffList,
        expenseLogs,
        planRows,
        podRecords,
        orders,
        overrides,
      }),
    [fleetVehicles, staffList, expenseLogs, planRows, podRecords, orders, overrides]
  );

  // Ensure selectedPersonName stays valid when switching between driver / helper modes
  useEffect(() => {
    if (personMode === 'all_drivers') {
      setSelectedPersonName('');
      return;
    }
    const list = personMode === 'helper' ? travelerDirectory.helpers : travelerDirectory.drivers;
    if (list.length > 0 && !list.some((item) => item.name === selectedPersonName)) {
      setSelectedPersonName(list[0].name);
    }
  }, [personMode, travelerDirectory, selectedPersonName]);

  // Keep document period label synced automatically when date range changes
  useEffect(() => {
    setPeriodLabel(buildAutoPeriodLabel(startDate, endDate));
  }, [startDate, endDate]);

  const detectedCycle = useMemo(
    () => detectPeriodCycle(startDate, endDate),
    [startDate, endDate]
  );
  const isWeek2 = detectedCycle === 'week2';

  // Main 28-column calculation ledger
  const ledger = useMemo(
    () =>
      calculateCompanyTripLedger({
        startDate,
        endDate,
        personMode,
        selectedPersonName,
        jobFilter,
        config,
        fuelPrices,
        overrides,
        planRows,
        podRecords,
        orders,
        expenseLogs,
        fleetVehicles,
        staffList,
      }),
    [
      startDate,
      endDate,
      personMode,
      selectedPersonName,
      jobFilter,
      config,
      fuelPrices,
      overrides,
      planRows,
      podRecords,
      orders,
      expenseLogs,
      fleetVehicles,
      staffList,
    ]
  );

  // จำนวนวันทำงาน นับจากวันที่มีประวัติการวิ่งงานจริงบนตาราง
  const effectiveWorkingDays = ledger.summary.defaultWorkingDays;

  // สวัสดิการเพิ่มเติมวิคที่ 2: ค่าโทรศัพท์ และ เบี้ยขยัน (กรณีไม่มีวันลาหรือหยุดงานเลย)
  const week2PhoneAllowance = useMemo(() => {
    if (!isWeek2 || effectiveWorkingDays <= 0) return 0;
    return Math.round((config.phoneAllowance || 0) * 100) / 100;
  }, [isWeek2, effectiveWorkingDays, config.phoneAllowance]);

  const week2DiligenceBonus = useMemo(() => {
    if (!isWeek2 || effectiveWorkingDays <= 0) return 0;
    if (ledger.totals.dayOffCount > 0) return 0;
    return Math.round((config.diligenceBonus || 0) * 100) / 100;
  }, [isWeek2, effectiveWorkingDays, ledger.totals.dayOffCount, config.diligenceBonus]);

  const summaryGrandTotal = useMemo(
    () =>
      Math.round(
        (ledger.summary.totalRewardPayable + week2PhoneAllowance + week2DiligenceBonus) * 100
      ) / 100,
    [ledger.summary.totalRewardPayable, week2PhoneAllowance, week2DiligenceBonus]
  );

  const todayFuelRecord = useMemo(
    () => fuelPrices.find((f) => f.priceDate === todayIso) || fuelPrices[0] || null,
    [fuelPrices, todayIso]
  );

  const travelerDisplayTitle = useMemo(() => {
    if (personMode === 'all_drivers') return 'พนักงานขับรถบริษัททุกคน';
    if (personMode === 'helper') {
      return selectedPersonName ? `เด็กติดรถ: ${selectedPersonName}` : 'เด็กติดรถทุกคน';
    }
    return selectedPersonName || 'พนักงานขับรถ';
  }, [personMode, selectedPersonName]);

  // Quick date presets (วิคที่ 1: 26-10 / วิคที่ 2: 11-25)
  const applyDatePreset = (preset: 'week1' | 'week2' | 'month' | 'last15') => {
    const [y, m, d] = todayIso.split('-').map(Number);
    const pad = (n: number) => String(n).padStart(2, '0');
    const lastDay = new Date(y, m, 0).getDate();
    if (preset === 'week1') {
      if (d >= 26) {
        const next = shiftYearMonth(y, m, 1);
        setStartDate(`${y}-${pad(m)}-26`);
        setEndDate(`${next.y}-${pad(next.m)}-10`);
      } else {
        const prev = shiftYearMonth(y, m, -1);
        setStartDate(`${prev.y}-${pad(prev.m)}-26`);
        setEndDate(`${y}-${pad(m)}-10`);
      }
    } else if (preset === 'week2') {
      setStartDate(`${y}-${pad(m)}-11`);
      setEndDate(`${y}-${pad(m)}-25`);
    } else if (preset === 'month') {
      setStartDate(`${y}-${pad(m)}-01`);
      setEndDate(`${y}-${pad(m)}-${pad(lastDay)}`);
    } else {
      const s = shiftDaysIso(todayIso, -14);
      setStartDate(s);
      setEndDate(todayIso);
    }
  };

  // Open edit modal for existing row
  const openRowEditModal = (row: CompanyTripCalculatedRow) => {
    if (!canEdit) return;
    const ov = row.override;
    setEditingRow(row);
    setIsAddingDayOffModal(false);
    setModalForm({
      tripDate: row.tripDate,
      personName: row.travelerName,
      personRole: row.travelerRole,
      isDayOff: row.isDayOff,
      dayOffReason: row.dayOffReason || '',
      note: row.note || '',
      manualRounds: ov?.manualRounds != null ? String(ov.manualRounds) : '',
      manualVehiclePlate: ov?.manualVehiclePlate ?? '',
      manualLocation: ov?.manualLocation ?? '',
      manualStopCount: ov?.manualStopCount != null ? String(ov.manualStopCount) : '',
      manualStartMileage: ov?.manualStartMileage != null ? String(ov.manualStartMileage) : '',
      manualEndMileage: ov?.manualEndMileage != null ? String(ov.manualEndMileage) : '',
      manualTollFee: ov?.manualTollFee != null ? String(ov.manualTollFee) : '',
      manualParkingFee: ov?.manualParkingFee != null ? String(ov.manualParkingFee) : '',
      manualAllowanceFee: ov?.manualAllowanceFee != null ? String(ov.manualAllowanceFee) : '',
      manualPreOrderTrips: ov?.manualPreOrderTrips != null ? String(ov.manualPreOrderTrips) : '',
      manualAcceptedPacks: ov?.manualAcceptedPacks != null ? String(ov.manualAcceptedPacks) : '',
      manualDeliveredPacks: ov?.manualDeliveredPacks != null ? String(ov.manualDeliveredPacks) : '',
      helperMode:
        ov?.hasHelperOverride === true
          ? 'yes'
          : ov?.hasHelperOverride === false
            ? 'no'
            : 'auto',
      helperNameOverride: ov?.helperNameOverride ?? '',
    });
  };

  // Open modal to add a standalone Day-Off or manual trip day
  const openAddDayOffModal = () => {
    if (!canEdit) return;
    const defaultRole: CompanyTripPersonRole = personMode === 'helper' ? 'helper' : 'driver';
    const defaultPerson =
      selectedPersonName ||
      (defaultRole === 'helper'
        ? travelerDirectory.helpers[0]?.name || ''
        : travelerDirectory.drivers[0]?.name || '');

    setEditingRow(null);
    setIsAddingDayOffModal(true);
    setModalForm({
      tripDate: startDate <= todayIso && todayIso <= endDate ? todayIso : startDate,
      personName: defaultPerson,
      personRole: defaultRole,
      isDayOff: true,
      dayOffReason: 'ลาป่วย',
      note: 'ลาป่วย',
      manualRounds: '',
      manualVehiclePlate: '',
      manualLocation: '',
      manualStopCount: '',
      manualStartMileage: '',
      manualEndMileage: '',
      manualTollFee: '',
      manualParkingFee: '',
      manualAllowanceFee: '',
      manualPreOrderTrips: '',
      manualAcceptedPacks: '',
      manualDeliveredPacks: '',
      helperMode: 'auto',
      helperNameOverride: '',
    });
  };

  const closeRowModal = () => {
    setEditingRow(null);
    setIsAddingDayOffModal(false);
    setModalForm(null);
  };

  const parseOptNum = (s: string): number | null => {
    const trimmed = s.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const handleSaveRowModal = async () => {
    if (!modalForm || !canEdit) return;
    if (!modalForm.tripDate || !modalForm.personName.trim()) {
      onShowToast?.('error', 'ข้อมูลไม่ครบ', 'กรุณาระบุวันที่และชื่อผู้เดินทาง');
      return;
    }

    setIsSavingModal(true);
    try {
      const overrideId = buildCompanyTripOverrideId(
        modalForm.tripDate,
        modalForm.personRole,
        modalForm.personName.trim()
      );
      const record: CompanyTripDayOverride = {
        overrideId,
        tripDate: modalForm.tripDate,
        personName: modalForm.personName.trim(),
        personRole: modalForm.personRole,
        isDayOff: modalForm.isDayOff,
        dayOffReason: modalForm.isDayOff
          ? modalForm.dayOffReason.trim() || 'วันหยุด'
          : '',
        note: modalForm.note.trim(),
        manualRounds: parseOptNum(modalForm.manualRounds),
        manualVehiclePlate: modalForm.manualVehiclePlate.trim() || null,
        manualLocation: modalForm.manualLocation.trim() || null,
        manualStopCount: parseOptNum(modalForm.manualStopCount),
        manualStartMileage: parseOptNum(modalForm.manualStartMileage),
        manualEndMileage: parseOptNum(modalForm.manualEndMileage),
        manualTollFee: parseOptNum(modalForm.manualTollFee),
        manualParkingFee: parseOptNum(modalForm.manualParkingFee),
        manualAllowanceFee: parseOptNum(modalForm.manualAllowanceFee),
        manualPreOrderTrips: parseOptNum(modalForm.manualPreOrderTrips),
        manualAcceptedPacks: parseOptNum(modalForm.manualAcceptedPacks),
        manualDeliveredPacks: parseOptNum(modalForm.manualDeliveredPacks),
        hasHelperOverride:
          modalForm.helperMode === 'yes'
            ? true
            : modalForm.helperMode === 'no'
              ? false
              : null,
        helperNameOverride: modalForm.helperNameOverride.trim() || null,
      };

      const res = await upsertCompanyTripDayOverride(
        record,
        currentUser.name || currentUser.email
      );
      if (res.missingTables) setMissingTables(true);
      setOverrides(loadLocalCompanyTripDayOverrides());
      onShowToast?.(
        'success',
        record.isDayOff ? 'บันทึกวันหยุดเรียบร้อย' : 'บันทึกการปรับแก้แถวเรียบร้อย',
        `${formatDateDDMMYYYY(record.tripDate)} — ${record.personName}`
      );
      closeRowModal();
    } catch (err: any) {
      onShowToast?.('error', 'บันทึกไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setIsSavingModal(false);
    }
  };

  const handleResetRowOverride = async () => {
    if (!editingRow?.override || !canEdit) return;
    setIsSavingModal(true);
    try {
      const res = await deleteCompanyTripDayOverride(editingRow.override.overrideId);
      if (res.missingTables) setMissingTables(true);
      setOverrides(loadLocalCompanyTripDayOverrides());
      onShowToast?.('info', 'คืนค่าคำนวณอัตโนมัติแล้ว', formatDateDDMMYYYY(editingRow.tripDate));
      closeRowModal();
    } finally {
      setIsSavingModal(false);
    }
  };

  // Settings tab handlers
  const handleSaveConfig = async () => {
    if (!canEdit) return;
    setIsSavingConfig(true);
    try {
      const res = await persistCompanyTripFeeConfig(
        draftConfig,
        currentUser.name || currentUser.email
      );
      if (res.missingTables) setMissingTables(true);
      setConfig(res.config);
      setDraftConfig(res.config);
      onShowToast?.(
        'success',
        'บันทึกเกณฑ์การคำนวณเรียบร้อย',
        'ตารางค่าเที่ยวรถบริษัทคำนวณใหม่ตามเกณฑ์ล่าสุดทันที'
      );
    } catch (err: any) {
      onShowToast?.('error', 'บันทึกเกณฑ์ไม่สำเร็จ', err?.message || 'เกิดข้อผิดพลาด');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleAddClosingTier = () => {
    const maxPacks = draftConfig.closing100Tiers.reduce((m, t) => Math.max(m, t.minPacks), 0);
    const nextTier: CompanyTripClosing100Tier = {
      id: `tier_${Date.now()}`,
      minPacks: maxPacks + 50,
      bonus: 50,
      note: '',
    };
    setDraftConfig((prev) => ({
      ...prev,
      closing100Tiers: [...prev.closing100Tiers, nextTier],
    }));
  };

  const handleUpdateClosingTier = (
    tierId: string,
    field: 'minPacks' | 'bonus' | 'note',
    value: string
  ) => {
    setDraftConfig((prev) => ({
      ...prev,
      closing100Tiers: prev.closing100Tiers.map((t) => {
        if (t.id !== tierId) return t;
        if (field === 'note') return { ...t, note: value };
        const n = Number(value);
        return { ...t, [field]: Number.isFinite(n) && n >= 0 ? n : 0 };
      }),
    }));
  };

  const handleDeleteClosingTier = (tierId: string) => {
    setDraftConfig((prev) => ({
      ...prev,
      closing100Tiers: prev.closing100Tiers.filter((t) => t.id !== tierId),
    }));
  };

  const handleSaveManualFuelPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const priceNum = Number(fuelPriceInput);
    if (!fuelDateInput || !Number.isFinite(priceNum) || priceNum < 10 || priceNum > 150) {
      onShowToast?.('error', 'ราคาน้ำมันไม่ถูกต้อง', 'กรุณาระบุวันที่และราคาต่อลิตรระหว่าง 10 - 150 บาท');
      return;
    }

    const res = await upsertDailyFuelPriceRecord(
      {
        priceDate: fuelDateInput,
        fuelType: fuelTypeInput.trim() || 'ดีเซล (ปตท.)',
        pricePerLiter: priceNum,
        source: 'แก้ไขด้วยตนเอง',
        isManualOverride: true,
        updatedAt: new Date().toISOString(),
      },
      currentUser.name || currentUser.email
    );
    if (res.missingTables) setMissingTables(true);
    setFuelPrices(loadLocalDailyFuelPrices());
    setFuelPriceInput('');
    onShowToast?.(
      'success',
      'บันทึกราคาน้ำมันรายวันแล้ว',
      `วันที่ ${formatDateDDMMYYYY(res.record.priceDate)}: ${res.record.pricePerLiter.toFixed(2)} บาท/ลิตร`
    );
  };

  const handleDeleteFuelPrice = async (priceDate: string) => {
    if (!canEdit) return;
    await deleteDailyFuelPriceRecord(priceDate);
    setFuelPrices(loadLocalDailyFuelPrices());
    onShowToast?.('info', 'ลบราคาน้ำมันรายวันแล้ว', formatDateDDMMYYYY(priceDate));
  };

  const handleExportExcel = () => {
    exportCompanyTripFeesToExcel(ledger, config, fuelPrices, {
      periodLabel,
      startDate,
      endDate,
      jobFilter,
      travelerTitle: travelerDisplayTitle,
      workingDays: effectiveWorkingDays,
      isWeek2,
      phoneAllowance: week2PhoneAllowance,
      diligenceBonus: week2DiligenceBonus,
      extraFooterNote,
    });
    onShowToast?.('success', 'ส่งออกไฟล์ Excel เรียบร้อย', 'ดาวน์โหลดไฟล์ตารางค่าเที่ยวรถบริษัทแล้ว');
  };

  const handlePrintReport = () => {
    printCompanyTripFees(ledger, config, {
      periodLabel,
      startDate,
      endDate,
      jobFilter,
      travelerTitle: travelerDisplayTitle,
      workingDays: effectiveWorkingDays,
      isWeek2,
      phoneAllowance: week2PhoneAllowance,
      diligenceBonus: week2DiligenceBonus,
      extraFooterNote,
    });
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(COMPANY_TRIP_FEES_SUPABASE_SQL);
      setSqlCopied(true);
      onShowToast?.('success', 'คัดลอก SQL แล้ว', 'นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
      setTimeout(() => setSqlCopied(false), 2500);
    } catch {
      onShowToast?.('error', 'คัดลอกไม่สำเร็จ', 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  return (
    <div className="w-full space-y-4">
      {/* Top Page Header Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl page-header-icon flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight truncate">
              ค่าเที่ยวรถบริษัท
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              คำนวณต้นทุนเดินรถ ค่าแรง ค่าตอบแทน Incentive และค่าปิด 100% พร้อมราคาน้ำมันดีเซล ปตท. รายวัน
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Today's PTT Fuel Price Badge */}
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs">
            <Fuel className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="text-amber-900 font-semibold">
              ดีเซล ปตท.:{' '}
              <span className="tabular-nums font-extrabold">
                {todayFuelRecord
                  ? `${todayFuelRecord.pricePerLiter.toFixed(2)} บ./ล.`
                  : `${config.fallbackFuelPrice.toFixed(2)} บ./ล.`}
              </span>
            </span>
            {todayFuelRecord && (
              <span className="text-[11px] text-amber-700 hidden sm:inline">
                ({formatDateDDMMYYYY(todayFuelRecord.priceDate)})
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleFetchTodayFuelPrice(true, false)}
              disabled={isFetchingFuel}
              title="ดึงราคาน้ำมันดีเซล ปตท. วันนี้อัตโนมัติ"
              className="p-1 rounded-lg text-amber-700 hover:bg-amber-200/60 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingFuel ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Sub-tab Switcher */}
          <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 border border-slate-200/70">
            <button
              type="button"
              onClick={() => setActiveSubTab('ledger')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                activeSubTab === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              ตารางค่าเที่ยว
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('settings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                activeSubTab === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              ตั้งค่าเกณฑ์ & ราคาน้ำมัน
            </button>
          </div>
        </div>
      </div>

      {/* Missing Supabase Tables Helper Banner */}
      {missingTables && canEdit && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900">
              <p className="font-bold">
                ยังไม่ได้สร้างตารางเก็บเกณฑ์ค่าเที่ยวและราคาน้ำมันใน Supabase (กำลังบันทึกสำรองในเครื่องนี้ชั่วคราว)
              </p>
              <p className="text-amber-700 mt-0.5">
                คัดลอกคำสั่ง SQL ไปรันครั้งเดียวใน Supabase SQL Editor เพื่อให้ทีมงานทุกคนซิงก์เกณฑ์ ราคาน้ำมันรายวัน และวันหยุดร่วมกันได้ทุกเครื่อง
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition shrink-0"
          >
            {sqlCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {sqlCopied ? 'คัดลอก SQL แล้ว' : 'คัดลอก SQL สร้างตาราง'}
          </button>
        </div>
      )}

      {activeSubTab === 'ledger' ? (
        <>
          {/* Filter & Action Toolbar Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3.5">
            {/* Row 1: Primary Filters */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 items-end">
              {/* Date Range */}
              <div className="xl:col-span-4 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    ตั้งแต่วันที่
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full h-9 pl-8 pr-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    ถึงวันที่
                  </label>
                  <div className="relative">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full h-9 pl-8 pr-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition"
                    />
                  </div>
                </div>
              </div>

              {/* Traveler Mode & Selector */}
              <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    รูปแบบผู้เดินทาง
                  </label>
                  <div className="h-9 grid grid-cols-3 items-center rounded-xl bg-slate-100 p-1 border border-slate-200/70">
                    {(
                      [
                        { id: 'all_drivers', label: 'ทั้งหมด' },
                        { id: 'driver', label: 'คนขับ' },
                        { id: 'helper', label: 'เด็กรถ' },
                      ] as Array<{ id: PersonViewMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPersonMode(m.id)}
                        className={`h-full rounded-lg text-[11px] font-bold transition ${
                          personMode === m.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    {personMode === 'helper'
                      ? 'เลือกเด็กติดรถ'
                      : personMode === 'driver'
                        ? 'เลือกพนักงานขับรถ'
                        : 'ขอบเขตพนักงาน'}
                  </label>
                  {personMode === 'all_drivers' ? (
                    <div className="h-9 px-3 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        พนักงานขับรถทุกคน ({travelerDirectory.drivers.length} คน)
                      </span>
                    </div>
                  ) : (
                    <select
                      value={selectedPersonName}
                      onChange={(e) => setSelectedPersonName(e.target.value)}
                      className="w-full h-9 px-3 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 focus:bg-white transition"
                    >
                      {(personMode === 'helper'
                        ? travelerDirectory.helpers
                        : travelerDirectory.drivers
                      ).length === 0 ? (
                        <option value="">
                          {personMode === 'helper'
                            ? 'ไม่พบรายชื่อเด็กติดรถในบันทึก'
                            : 'ไม่พบรายชื่อพนักงานขับรถ'}
                        </option>
                      ) : (
                        (personMode === 'helper'
                          ? travelerDirectory.helpers
                          : travelerDirectory.drivers
                        ).map((opt) => (
                          <option key={`${opt.role}-${opt.name}`} value={opt.name}>
                            {opt.name}
                            {opt.regularPlate ? ` (${opt.regularPlate})` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  )}
                </div>
              </div>

              {/* Job Type Filter */}
              <div className="xl:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  ประเภทงานจัดส่ง
                </label>
                <div className="h-9 grid grid-cols-3 items-center rounded-xl bg-slate-100 p-1 border border-slate-200/70">
                  {(
                    [
                      { id: 'all', label: 'ทั้งหมด' },
                      { id: 'online', label: 'ออนไลน์' },
                      { id: 'sales', label: 'งานเซลล์' },
                    ] as Array<{ id: CompanyTripJobFilter; label: string }>
                  ).map((jf) => (
                    <button
                      key={jf.id}
                      type="button"
                      onClick={() => setJobFilter(jf.id)}
                      className={`h-full rounded-lg text-[11px] font-bold transition ${
                        jobFilter === jf.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {jf.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Row 2: Quick Presets, Document Title & Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap items-center gap-1">
                  {[
                    { id: 'week1' as const, label: 'วิคที่ 1 (26–10)', active: detectedCycle === 'week1' },
                    { id: 'week2' as const, label: 'วิคที่ 2 (11–25)', active: detectedCycle === 'week2' },
                    { id: 'month' as const, label: 'ทั้งเดือนนี้', active: false },
                    { id: 'last15' as const, label: '15 วันล่าสุด', active: false },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyDatePreset(p.id)}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold transition ${
                        p.active
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="ชื่อรอบ/วิค สำหรับหัวเอกสาร"
                  className="h-8 px-3 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg w-full sm:w-60 focus:outline-none focus:border-blue-500 focus:bg-white transition"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    onClick={openAddDayOffModal}
                    className="h-8 inline-flex items-center gap-1.5 px-3 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 text-xs font-bold transition"
                  >
                    <Moon className="w-3.5 h-3.5" />
                    เพิ่มวันหยุด
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadAllSourceData(false)}
                  disabled={isLoadingData}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
                  รีเฟรช
                </button>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  className="h-8 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-xs"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  ส่งออก Excel
                </button>
                <button
                  type="button"
                  onClick={handlePrintReport}
                  className="h-8 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition shadow-xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  พิมพ์
                </button>
              </div>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold text-slate-500">เที่ยววิ่งจริง</span>
                {ledger.totals.dayOffCount > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-900 text-white">
                    หยุด {ledger.totals.dayOffCount}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                <span className="text-xl font-extrabold text-slate-900">
                  {formatThaiInt(ledger.totals.activeTripCount)}
                </span>
                <span className="text-xs font-semibold text-slate-400">เที่ยว</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums truncate">
                {formatThaiInt(ledger.totals.totalStops)} จุด • {formatThaiInt(ledger.totals.totalRounds)} รอบ
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="text-[11px] font-bold text-slate-500">ค่าน้ำมันรวม</div>
              <div className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                ฿{formatThaiNumeric(ledger.totals.totalFuelCost)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums truncate">
                {formatThaiInt(ledger.totals.totalDistanceKm)} กม. ({config.fuelConsumptionKmPerLiter} กม./ล.)
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="text-[11px] font-bold text-slate-500">ยอดส่งสำเร็จ / ยอดรับ</div>
              <div className="mt-1.5 flex items-baseline gap-1 tabular-nums">
                <span className="text-xl font-extrabold text-emerald-700">
                  {formatThaiInt(ledger.totals.totalDeliveredPacks)}
                </span>
                <span className="text-xs font-semibold text-slate-400">
                  / {formatThaiInt(ledger.totals.totalAcceptedPacks)}
                </span>
              </div>
              <div className="text-[11px] text-emerald-600 font-bold mt-1 tabular-nums">
                สำเร็จ {ledger.averages.avgDeliveryPercent}%
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="text-[11px] font-bold text-slate-500">รวมต้นทุนรถ</div>
              <div className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums">
                ฿{formatThaiNumeric(ledger.totals.totalSubtotalVehicleCost)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1 tabular-nums truncate">
                เฉลี่ย ฿{formatThaiNumeric(ledger.averages.avgSubtotalVehicleCost)} / เที่ยว
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="text-[11px] font-bold text-emerald-800">รวมค่าตอบแทน</div>
              <div className="mt-1.5 text-xl font-extrabold text-emerald-700 tabular-nums">
                ฿{formatThaiNumeric(ledger.totals.totalSubtotalReward)}
              </div>
              <div className="text-[11px] text-emerald-700/80 mt-1 tabular-nums truncate">
                Inc ฿{formatThaiNumeric(ledger.totals.totalIncentive)} • ปิด100% ฿{formatThaiNumeric(ledger.totals.totalClosing100)}
              </div>
            </div>

            <div className="rounded-2xl border border-blue-200/80 bg-blue-50/40 p-3.5 shadow-xs flex flex-col justify-between">
              <div className="text-[11px] font-bold text-blue-800">รวมค่าใช้จ่ายสุทธิ</div>
              <div className="mt-1.5 text-xl font-extrabold text-blue-700 tabular-nums">
                ฿{formatThaiNumeric(ledger.totals.totalGrandExpense)}
              </div>
              <div className="text-[11px] text-blue-700/80 mt-1 tabular-nums truncate">
                เฉลี่ย/แพ็ค ฿{formatThaiNumeric(ledger.averages.avgCostPerPack)}
              </div>
            </div>
          </div>

          {/* Master Ledger Table Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-800">
                <span>{periodLabel}</span>
                <span className="text-slate-300">•</span>
                <span className="text-blue-700">{travelerDisplayTitle}</span>
                <span className="text-slate-300">•</span>
                <span className="text-slate-600">
                  {jobFilter === 'online'
                    ? 'งานออนไลน์'
                    : jobFilter === 'sales'
                      ? 'งานเซลล์'
                      : 'งานออนไลน์ + งานเซลล์'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                {canEdit
                  ? 'กดไอคอนแก้ไขท้ายแถวเพื่อตั้งวันหยุด (ไฮไลท์สีดำ) หรือปรับแก้ข้อมูลเฉพาะวัน'
                  : 'เลื่อนซ้าย-ขวาเพื่อดูรายละเอียดทั้งหมด'}
              </div>
            </div>

            <div className="overflow-x-auto w-full">
              <table className="w-full border-collapse text-xs tabular-nums min-w-[2180px]">
                <thead>
                  {/* Clean Group Banner Row (No Numbers) */}
                  <tr className="text-[11px] font-extrabold text-slate-700 border-b border-slate-300">
                    <th
                      colSpan={8}
                      className="bg-amber-100/75 px-3 py-1.5 text-center border-r border-slate-300"
                    >
                      ข้อมูลการวิ่งงาน
                    </th>
                    <th
                      colSpan={10}
                      className="bg-lime-100/75 px-3 py-1.5 text-center border-r border-slate-300"
                    >
                      ระยะทางและต้นทุนเดินรถ
                    </th>
                    <th
                      colSpan={8}
                      className="bg-emerald-100/75 px-3 py-1.5 text-center border-r border-slate-300"
                    >
                      ผลงานจัดส่งและค่าตอบแทน
                    </th>
                    <th
                      colSpan={canEdit ? 3 : 2}
                      className="bg-teal-100/85 px-3 py-1.5 text-center"
                    >
                      สรุปสุทธิ
                    </th>
                  </tr>

                  {/* Clean Column Headers (No Numbers) */}
                  <tr className="text-[11px] font-bold text-slate-800 border-b-2 border-slate-300">
                    <th className="sticky left-0 z-20 w-[48px] min-w-[48px] bg-amber-50 px-2 py-2.5 text-center border-r border-slate-200">
                      ลำดับ
                    </th>
                    <th className="sticky left-[48px] z-20 w-[92px] min-w-[92px] bg-amber-50 px-2 py-2.5 text-center border-r border-slate-200">
                      วันที่
                    </th>
                    <th className="sticky left-[140px] z-20 w-[130px] min-w-[130px] bg-amber-50 px-2.5 py-2.5 text-left border-r-2 border-slate-300 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                      ผู้เดินทาง
                    </th>
                    <th className="bg-amber-50/80 px-2 py-2.5 text-center border-r border-slate-200 w-[48px]">
                      รอบ
                    </th>
                    <th className="bg-amber-50/80 px-2 py-2.5 text-center border-r border-slate-200 w-[90px]">
                      ทะเบียนรถ
                    </th>
                    <th className="bg-amber-50/80 px-2.5 py-2.5 text-left border-r border-slate-200 min-w-[230px]">
                      สถานที่
                    </th>
                    <th className="bg-amber-50/80 px-2.5 py-2.5 text-left border-r border-slate-200 min-w-[115px]">
                      หมายเหตุ
                    </th>
                    <th className="bg-amber-50/80 px-2 py-2.5 text-right border-r border-slate-300 w-[64px]">
                      จำนวนจุด
                    </th>

                    {/* Mileage & Vehicle Costs */}
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[76px]">
                      ไมล์ไป
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[76px]">
                      ไมล์กลับ
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[68px]">
                      ระยะทาง
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[96px]">
                      <div>ค่าน้ำมัน</div>
                      <div className="text-[10px] font-medium text-slate-500">
                        ({config.fuelConsumptionKmPerLiter} กม./ลิตร)
                      </div>
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[74px]">
                      ค่าทางด่วน
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[68px]">
                      ค่าจอดรถ
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[78px]">
                      ค่าแรงคนขับ
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[78px]">
                      ค่าแรงเด็กรถ
                    </th>
                    <th className="bg-lime-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[74px]">
                      ต้นทุนรถ
                    </th>
                    <th className="bg-lime-100/90 px-2 py-2.5 text-right border-r border-slate-300 w-[86px]">
                      รวม
                    </th>

                    {/* Delivery & Rewards */}
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[66px]">
                      ยอดรับ
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[66px]">
                      ยอดส่ง
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[64px]">
                      % จัดส่ง
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[56px]">
                      ตัวคูณ
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[72px]">
                      เบี้ยเลี้ยง
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[76px]">
                      Incentive
                    </th>
                    <th className="bg-emerald-50/80 px-2 py-2.5 text-right border-r border-slate-200 w-[68px]">
                      ปิด 100%
                    </th>
                    <th className="bg-emerald-100/90 px-2 py-2.5 text-right border-r border-slate-300 w-[82px]">
                      รวม
                    </th>

                    {/* Net Summary */}
                    <th className="bg-teal-100/90 px-2 py-2.5 text-right border-r border-slate-200 w-[92px]">
                      รวมค่าใช้จ่าย
                    </th>
                    <th className="bg-teal-100/90 px-2 py-2.5 text-right border-r border-slate-200 w-[74px]">
                      เฉลี่ย/แพค
                    </th>
                    {canEdit && (
                      <th className="bg-slate-100 px-2 py-2.5 text-center w-[60px]">จัดการ</th>
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {isLoadingData && ledger.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 29 : 28}
                        className="px-6 py-14 text-center text-slate-500"
                      >
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-600" />
                        กำลังดึงข้อมูลการจัดส่งและค่าใช้จ่ายพนักงานขับรถ...
                      </td>
                    </tr>
                  ) : ledger.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 29 : 28}
                        className="px-6 py-14 text-center text-slate-500"
                      >
                        <p className="font-bold text-slate-700">
                          ไม่พบรายการวิ่งงานในช่วงวันที่ {formatDateDDMMYYYY(startDate)} –{' '}
                          {formatDateDDMMYYYY(endDate)}
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          ลองเปลี่ยนช่วงวันที่ ตัวกรองพนักงานขับรถ/เด็กติดรถ หรือกดปุ่ม "เพิ่มวันหยุด / บันทึกเพิ่ม"
                        </p>
                      </td>
                    </tr>
                  ) : (
                    ledger.rows.map((r, idx) => {
                      const isBlack = r.isDayOff;
                      const stickyBg = isBlack
                        ? 'bg-zinc-950 text-white'
                        : idx % 2 === 1
                          ? 'bg-slate-50 text-slate-900'
                          : 'bg-white text-slate-900';

                      return (
                        <tr
                          key={r.rowKey}
                          className={
                            isBlack
                              ? 'bg-zinc-950 text-white font-semibold'
                              : `${idx % 2 === 1 ? 'bg-slate-50/60' : 'bg-white'} hover:bg-blue-50/40 transition-colors`
                          }
                        >
                          {/* 1. ลำดับ */}
                          <td
                            className={`sticky left-0 z-10 px-2 py-2 text-center border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            } ${stickyBg}`}
                          >
                            {r.rowIndex}
                          </td>
                          {/* 2. วันที่ */}
                          <td
                            className={`sticky left-[48px] z-10 px-2 py-2 text-center whitespace-nowrap border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            } ${stickyBg}`}
                          >
                            {formatDateDDMMYYYY(r.tripDate)}
                          </td>
                          {/* 3. ผู้เดินทาง */}
                          <td
                            className={`sticky left-[140px] z-10 px-2.5 py-2 whitespace-nowrap border-r-2 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] ${
                              isBlack ? 'border-zinc-800' : 'border-slate-300'
                            } ${stickyBg}`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold truncate max-w-[100px]">
                                {r.travelerName}
                              </span>
                              {r.hasOverride && !isBlack && (
                                <span
                                  title="มีการปรับแก้เฉพาะแถว"
                                  className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                                />
                              )}
                            </div>
                            {r.travelerRole === 'driver' && r.hasHelper && !isBlack && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[115px]">
                                +เด็กรถ{r.helperName ? `: ${r.helperName}` : ''}
                              </div>
                            )}
                            {r.travelerRole === 'helper' && r.driverName && !isBlack && (
                              <div className="text-[10px] text-slate-400 truncate max-w-[115px]">
                                คู่คนขับ: {r.driverName}
                              </div>
                            )}
                          </td>

                          {/* 4. รอบ */}
                          <td
                            className={`px-2 py-2 text-center border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack ? '' : r.rounds}
                          </td>
                          {/* 5. ทะเบียนรถ */}
                          <td
                            className={`px-2 py-2 text-center whitespace-nowrap border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {r.vehiclePlate || '-'}
                          </td>
                          {/* 6. สถานที่ */}
                          <td
                            className={`px-2.5 py-2 border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack ? (
                              <span className="inline-flex items-center gap-1.5 text-white/90">
                                <Moon className="w-3.5 h-3.5 text-amber-400" />
                                วันหยุด / ไม่ได้ออกวิ่งงาน
                              </span>
                            ) : (
                              <span className="text-slate-800">{r.location || '-'}</span>
                            )}
                          </td>
                          {/* 7. หมายเหตุ */}
                          <td
                            className={`px-2.5 py-2 border-r ${
                              isBlack ? 'border-zinc-800 text-amber-300 font-bold' : 'border-slate-200 text-slate-600'
                            }`}
                          >
                            {isBlack ? r.dayOffReason || r.note || 'วันหยุด' : r.note}
                          </td>
                          {/* 8. จำนวนจุด */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-300'
                            }`}
                          >
                            {isBlack || r.stopCount <= 0 ? '' : formatThaiInt(r.stopCount)}
                          </td>

                          {/* 9. ไมล์ไป */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.startMileage === null
                              ? ''
                              : formatThaiInt(r.startMileage)}
                          </td>
                          {/* 10. ไมล์กลับ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.endMileage === null ? '' : formatThaiInt(r.endMileage)}
                          </td>
                          {/* 11. ระยะทาง */}
                          <td
                            className={`px-2 py-2 text-right font-semibold border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.distanceKm <= 0 ? '' : formatThaiInt(r.distanceKm)}
                          </td>
                          {/* 12. ค่าน้ำมัน */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {!isBlack && r.fuelCost > 0 && (
                              <div>
                                <div className="font-medium text-slate-900">
                                  {formatThaiNumeric(r.fuelCost)}
                                </div>
                                <div
                                  className={`text-[10px] ${
                                    r.fuelPriceIsFallback ? 'text-amber-600' : 'text-slate-400'
                                  }`}
                                  title={
                                    r.fuelPriceIsFallback
                                      ? `ใช้ราคาน้ำมันอ้างอิง ${r.fuelPriceUsed.toFixed(2)} บ./ลิตร (ยังไม่มีราคาบันทึกตรงวัน)`
                                      : `ราคาดีเซล ปตท. วันที่ ${formatDateDDMMYYYY(r.tripDate)}: ${r.fuelPriceUsed.toFixed(2)} บ./ลิตร`
                                  }
                                >
                                  @{r.fuelPriceUsed.toFixed(2)}/ล.
                                </div>
                              </div>
                            )}
                          </td>
                          {/* 13. ค่าทางด่วน */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.tollFee <= 0 ? '' : formatThaiNumeric(r.tollFee)}
                          </td>
                          {/* 14. ค่าจอดรถ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.parkingFee <= 0 ? '' : formatThaiNumeric(r.parkingFee)}
                          </td>
                          {/* 15. ค่าแรง คนขับ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack ? '' : formatThaiNumeric(r.driverWage)}
                          </td>
                          {/* 16. ค่าแรง เด็กรถ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.helperWage <= 0 ? '' : formatThaiNumeric(r.helperWage)}
                          </td>
                          {/* 17. ต้นทุนรถ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack ? '' : formatThaiNumeric(r.vehicleCost)}
                          </td>
                          {/* 18. รวม (ต้นทุนรถ) */}
                          <td
                            className={`px-2 py-2 text-right font-bold border-r ${
                              isBlack
                                ? 'border-zinc-800'
                                : 'border-slate-300 bg-lime-50/40 text-slate-900'
                            }`}
                          >
                            {isBlack ? '' : formatThaiNumeric(r.subtotalVehicleCost)}
                          </td>

                          {/* 19. ยอดรับ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.acceptedPacks <= 0 ? '' : formatThaiInt(r.acceptedPacks)}
                          </td>
                          {/* 20. ยอดส่ง */}
                          <td
                            className={`px-2 py-2 text-right font-semibold border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.deliveredPacks <= 0
                              ? ''
                              : formatThaiInt(r.deliveredPacks)}
                          </td>
                          {/* 21. % จัดส่ง */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {!isBlack && r.acceptedPacks > 0 && (
                              <span
                                className={
                                  r.deliveryPercent >= 100
                                    ? 'text-emerald-700 font-bold'
                                    : 'text-amber-700 font-semibold'
                                }
                              >
                                {r.deliveryPercent}%
                              </span>
                            )}
                          </td>
                          {/* 22. ตัวคูณ */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.multiplier === null
                              ? ''
                              : formatThaiNumeric(r.multiplier)}
                          </td>
                          {/* 23. เบี้ยเลี้ยง */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                            title={
                              !isBlack && r.preOrderTrips > 0
                                ? `งานเซลล์ Pre-Order ${r.preOrderTrips} เที่ยว (เบี้ยเลี้ยงตามเกณฑ์ ${formatThaiNumeric(r.preOrderAllowanceFee)} บาท)`
                                : undefined
                            }
                          >
                            {!isBlack && r.allowanceFee > 0 && (
                              <div>
                                <div>{formatThaiNumeric(r.allowanceFee)}</div>
                                {r.preOrderTrips > 0 && (
                                  <div className="text-[10px] font-semibold text-violet-700 leading-tight whitespace-nowrap">
                                    Pre-Order {r.preOrderTrips} เที่ยว
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          {/* 24. Incentive */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.incentiveAmount <= 0
                              ? ''
                              : formatThaiNumeric(r.incentiveAmount)}
                          </td>
                          {/* 25. ปิด 100% */}
                          <td
                            className={`px-2 py-2 text-right border-r ${
                              isBlack ? 'border-zinc-800' : 'border-slate-200'
                            }`}
                          >
                            {isBlack || r.closing100Bonus <= 0
                              ? ''
                              : formatThaiNumeric(r.closing100Bonus)}
                          </td>
                          {/* 26. รวม (ค่าตอบแทน) */}
                          <td
                            className={`px-2 py-2 text-right font-bold border-r ${
                              isBlack
                                ? 'border-zinc-800'
                                : 'border-slate-300 bg-emerald-50/50 text-emerald-800'
                            }`}
                          >
                            {isBlack || r.subtotalReward <= 0
                              ? ''
                              : formatThaiNumeric(r.subtotalReward)}
                          </td>

                          {/* 27. รวมค่าใช้จ่าย */}
                          <td
                            className={`px-2 py-2 text-right font-extrabold border-r ${
                              isBlack
                                ? 'border-zinc-800'
                                : 'border-slate-200 bg-teal-50/40 text-slate-900'
                            }`}
                          >
                            {isBlack ? '' : formatThaiNumeric(r.grandTotalExpense)}
                          </td>
                          {/* 28. เฉลี่ย/แพค */}
                          <td
                            className={`px-2 py-2 text-right font-bold border-r ${
                              isBlack
                                ? 'border-zinc-800'
                                : 'border-slate-200 bg-teal-50/40 text-blue-700'
                            }`}
                          >
                            {isBlack || r.avgCostPerPack <= 0
                              ? ''
                              : formatThaiNumeric(r.avgCostPerPack)}
                          </td>

                          {/* Action */}
                          {canEdit && (
                            <td className="px-2 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => openRowEditModal(r)}
                                className={`inline-flex items-center justify-center p-1.5 rounded-lg transition ${
                                  isBlack
                                    ? 'text-amber-300 hover:bg-zinc-800'
                                    : 'text-slate-500 hover:text-blue-700 hover:bg-blue-50'
                                }`}
                                title="แก้ไขแถว / ตั้งวันหยุด"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Footer Totals & Averages */}
                {ledger.rows.length > 0 && (
                  <tfoot className="border-t-2 border-slate-400">
                    {/* รวมทั้งหมด */}
                    <tr className="bg-slate-100 font-extrabold text-slate-900">
                      <td className="sticky left-0 z-10 bg-slate-100 px-2 py-2.5 border-r border-slate-200" />
                      <td className="sticky left-[48px] z-10 bg-slate-100 px-2 py-2.5 border-r border-slate-200" />
                      <td className="sticky left-[140px] z-10 bg-slate-100 px-2.5 py-2.5 border-r-2 border-slate-300 text-slate-900">
                        รวมทั้งหมด
                      </td>
                      <td className="px-2 py-2.5 text-center border-r border-slate-200">
                        {formatThaiInt(ledger.totals.totalRounds)}
                      </td>
                      <td className="px-2 py-2.5 border-r border-slate-200" />
                      <td className="px-2.5 py-2.5 border-r border-slate-200 text-slate-500 font-semibold">
                        ({ledger.totals.activeTripCount} เที่ยววิ่ง)
                      </td>
                      <td className="px-2.5 py-2.5 border-r border-slate-200" />
                      <td className="px-2 py-2.5 text-right border-r border-slate-300">
                        {formatThaiInt(ledger.totals.totalStops)}
                      </td>
                      <td className="px-2 py-2.5 border-r border-slate-200" />
                      <td className="px-2 py-2.5 border-r border-slate-200" />
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.totals.totalDistanceKm)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.totals.totalFuelCost)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalTollFee > 0
                          ? formatThaiNumeric(ledger.totals.totalTollFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalParkingFee > 0
                          ? formatThaiNumeric(ledger.totals.totalParkingFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.totals.totalDriverWage)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalHelperWage > 0
                          ? formatThaiNumeric(ledger.totals.totalHelperWage)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.totals.totalVehicleCost)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-300 bg-lime-100/70">
                        {formatThaiNumeric(ledger.totals.totalSubtotalVehicleCost)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.totals.totalAcceptedPacks)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.totals.totalDeliveredPacks)}
                      </td>
                      <td className="px-2 py-2.5 border-r border-slate-200" />
                      <td className="px-2 py-2.5 border-r border-slate-200" />
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalAllowanceFee > 0
                          ? formatThaiNumeric(ledger.totals.totalAllowanceFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalIncentive > 0
                          ? formatThaiNumeric(ledger.totals.totalIncentive)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200">
                        {ledger.totals.totalClosing100 > 0
                          ? formatThaiNumeric(ledger.totals.totalClosing100)
                          : ''}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-300 bg-emerald-100/70 text-emerald-900">
                        {formatThaiNumeric(ledger.totals.totalSubtotalReward)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 bg-teal-100/70">
                        {formatThaiNumeric(ledger.totals.totalGrandExpense)}
                      </td>
                      <td className="px-2 py-2.5 border-r border-slate-200 bg-teal-100/70" />
                      {canEdit && <td className="px-2 py-2.5" />}
                    </tr>

                    {/* ค่าเฉลี่ยรวม */}
                    <tr className="bg-slate-50 font-bold text-slate-700 border-t border-slate-200">
                      <td className="sticky left-0 z-10 bg-slate-50 px-2 py-2 border-r border-slate-200" />
                      <td className="sticky left-[48px] z-10 bg-slate-50 px-2 py-2 border-r border-slate-200" />
                      <td className="sticky left-[140px] z-10 bg-slate-50 px-2.5 py-2 border-r-2 border-slate-300">
                        ค่าเฉลี่ยรวม
                      </td>
                      <td className="px-2 py-2 border-r border-slate-200" />
                      <td className="px-2 py-2 border-r border-slate-200" />
                      <td className="px-2.5 py-2 border-r border-slate-200" />
                      <td className="px-2.5 py-2 border-r border-slate-200" />
                      <td className="px-2 py-2 border-r border-slate-300" />
                      <td className="px-2 py-2 border-r border-slate-200" />
                      <td className="px-2 py-2 border-r border-slate-200" />
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.averages.avgDistanceKm)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.averages.avgFuelCost)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgTollFee > 0
                          ? formatThaiNumeric(ledger.averages.avgTollFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgParkingFee > 0
                          ? formatThaiNumeric(ledger.averages.avgParkingFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.averages.avgDriverWage)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgHelperWage > 0
                          ? formatThaiNumeric(ledger.averages.avgHelperWage)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.averages.avgVehicleCost)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-300">
                        {formatThaiNumeric(ledger.averages.avgSubtotalVehicleCost)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.averages.avgAcceptedPacks)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiInt(ledger.averages.avgDeliveredPacks)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgDeliveryPercent}%
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgMultiplier !== null
                          ? formatThaiNumeric(ledger.averages.avgMultiplier)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgAllowanceFee > 0
                          ? formatThaiNumeric(ledger.averages.avgAllowanceFee)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgIncentive > 0
                          ? formatThaiNumeric(ledger.averages.avgIncentive)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {ledger.averages.avgClosing100 > 0
                          ? formatThaiNumeric(ledger.averages.avgClosing100)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-300">
                        {ledger.averages.avgSubtotalReward > 0
                          ? formatThaiNumeric(ledger.averages.avgSubtotalReward)
                          : ''}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200">
                        {formatThaiNumeric(ledger.averages.avgGrandExpense)}
                      </td>
                      <td className="px-2 py-2 text-right border-r border-slate-200 text-blue-700 font-extrabold">
                        {ledger.averages.avgCostPerPack > 0
                          ? formatThaiNumeric(ledger.averages.avgCostPerPack)
                          : ''}
                      </td>
                      {canEdit && <td className="px-2 py-2" />}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {/* Bottom Summary Box matching Reference Image 1 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900">
                  สรุปค่าใช้จ่ายเดินทาง และวันทำงาน
                </span>
                {isWeek2 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
                    วิคที่ 2 (11–25)
                  </span>
                )}
              </div>
              <div className="divide-y divide-slate-100 text-xs tabular-nums">
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-700">จำนวนวันทำงาน</span>
                    <span className="text-[10px] text-slate-400 ml-1.5">(นับจากวันวิ่งงานจริง)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900">
                      {formatThaiInt(effectiveWorkingDays)}
                    </span>
                    <span className="text-slate-500 w-9">วัน</span>
                  </div>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">เที่ยววิ่งทั้งหมด</span>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900">
                      {formatThaiInt(ledger.summary.totalTrips)}
                    </span>
                    <span className="text-slate-500 w-9">เที่ยว</span>
                  </div>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">เฉลี่ยวิ่ง / เที่ยว</span>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900">
                      {formatThaiNumeric(
                        ledger.summary.avgRoundsPerTrip,
                        ledger.summary.avgRoundsPerTrip % 1 === 0 ? 0 : 2
                      )}
                    </span>
                    <span className="text-slate-500 w-9">รอบ</span>
                  </div>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">ค่าเบี้ยเลี้ยง (รวมค่าตอบแทน)</span>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-emerald-700">
                      {formatThaiNumeric(ledger.summary.totalRewardPayable)}
                    </span>
                    <span className="text-slate-500 w-9">บาท</span>
                  </div>
                </div>
                {isWeek2 && (
                  <>
                    <div className="px-4 py-2.5 flex items-center justify-between">
                      <span className="font-semibold text-slate-700">ค่าโทรศัพท์</span>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900">
                          {formatThaiNumeric(week2PhoneAllowance)}
                        </span>
                        <span className="text-slate-500 w-9">บาท</span>
                      </div>
                    </div>
                    <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-700">เบี้ยขยัน</span>
                        {ledger.totals.dayOffCount > 0 ? (
                          <span className="text-[10px] font-semibold text-rose-600">
                            (มีวันลา/หยุด {ledger.totals.dayOffCount} วัน)
                          </span>
                        ) : effectiveWorkingDays > 0 ? (
                          <span className="text-[10px] font-semibold text-emerald-600">
                            (ไม่มีวันลา/หยุด)
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-extrabold ${
                            week2DiligenceBonus > 0 ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {formatThaiNumeric(week2DiligenceBonus)}
                        </span>
                        <span className="text-slate-500 w-9">บาท</span>
                      </div>
                    </div>
                  </>
                )}
                <div className="px-4 py-3 flex items-center justify-between bg-emerald-50/50">
                  <span className="font-extrabold text-slate-900">รวม</span>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-extrabold text-emerald-700">
                      {formatThaiNumeric(summaryGrandTotal)}
                    </span>
                    <span className="text-slate-700 font-bold w-9">บาท</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-col justify-between gap-3">
              <div>
                <h3 className="text-xs font-extrabold text-slate-900 mb-2">
                  หมายเหตุ / สรุปวันหยุดประจำรอบ
                </h3>
                {ledger.summary.dayOffNotes.length > 0 ? (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {ledger.summary.dayOffNotes.map((item, i) => (
                      <div
                        key={`${item.date}-${i}`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 text-white text-xs font-semibold"
                      >
                        <Moon className="w-3 h-3 text-amber-400" />
                        <span>
                          วันที่ {formatDateDDMMYYYY(item.date)} ({item.personName}) — {item.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 mb-3">
                    ไม่มีบันทึกวันหยุดในช่วงวันที่ที่เลือก (สามารถกดปุ่ม "เพิ่มวันหยุด" เพื่อเพิ่มและไฮไลท์แถวสีดำ)
                  </p>
                )}

                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  หมายเหตุเพิ่มเติมท้ายเอกสาร (แสดงตอนพิมพ์ / ส่งออก Excel)
                </label>
                <textarea
                  rows={2}
                  value={extraFooterNote}
                  onChange={(e) => setExtraFooterNote(e.target.value)}
                  placeholder="ระบุหมายเหตุเพิ่มเติมท้ายเอกสาร (ถ้ามี)..."
                  className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
              <div className="text-[11px] text-slate-400 flex items-center justify-between pt-2 border-t border-slate-100">
                <span>
                  เกณฑ์ปัจจุบัน: ค่าแรงคนขับ {config.driverDailyWage} / เด็กรถ {config.helperDailyWage} / ต้นทุนรถ {config.vehicleDailyCost} บ. • วิคที่ 2 ค่าโทรศัพท์ {config.phoneAllowance} / เบี้ยขยัน {config.diligenceBonus} บ.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('settings')}
                  className="text-blue-600 hover:underline font-bold shrink-0 ml-2"
                >
                  ปรับเกณฑ์
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        /* ================================================================ */
        /* TAB 2: SETTINGS & DAILY PTT FUEL PRICE MANAGEMENT               */
        /* ================================================================ */
        <div className="space-y-4">
          {/* Card 1: Daily Wage, Vehicle Cost & Fuel Consumption */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Sliders className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    เกณฑ์ค่าแรง ต้นทุนรถ และอัตราสิ้นเปลือง
                  </h3>
                  <p className="text-xs text-slate-500">
                    นำไปคำนวณค่าน้ำมัน ค่าแรงคนขับ ค่าแรงเด็กรถ และต้นทุนรถโดยอัตโนมัติ
                  </p>
                </div>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDraftConfig(DEFAULT_COMPANY_TRIP_FEE_CONFIG)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    คืนค่าเริ่มต้น
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveConfig()}
                    disabled={isSavingConfig}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition shadow-xs disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSavingConfig ? 'กำลังบันทึก...' : 'บันทึกเกณฑ์ทั้งหมด'}
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {[
                {
                  label: 'ค่าแรงคนขับ (บาท/วัน)',
                  key: 'driverDailyWage' as const,
                  step: '1',
                },
                {
                  label: 'ค่าแรงเด็กรถ (บาท/วัน)',
                  key: 'helperDailyWage' as const,
                  step: '1',
                },
                {
                  label: 'ต้นทุนรถ (บาท/วัน)',
                  key: 'vehicleDailyCost' as const,
                  step: '1',
                },
                {
                  label: 'อัตราสิ้นเปลือง (กม./ลิตร)',
                  key: 'fuelConsumptionKmPerLiter' as const,
                  step: '0.1',
                },
                {
                  label: 'ราคาน้ำมันสำรอง (บาท/ลิตร)',
                  key: 'fallbackFuelPrice' as const,
                  step: '0.01',
                },
              ].map((field) => (
                <div key={field.key} className="bg-slate-50 rounded-xl p-3 border border-slate-200/70">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    {field.label}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={field.step}
                    disabled={!canEdit}
                    value={draftConfig[field.key]}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        [field.key]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full px-3 py-2 text-sm font-extrabold text-slate-900 bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:border-blue-500 disabled:bg-slate-100"
                  />
                </div>
              ))}
            </div>

            {/* Week 2 Allowances: Phone Allowance & Diligence Bonus */}
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              <div>
                <h4 className="text-xs font-extrabold text-slate-800">
                  เกณฑ์สวัสดิการเพิ่มเติมประจำวิคที่ 2 (วันที่ 11–25)
                </h4>
                <p className="text-[11px] text-slate-500">
                  ดึงไปแสดงและรวมยอดในตารางสรุปด้านล่างโดยอัตโนมัติเมื่อเลือกวิคที่ 2 (เบี้ยขยันจ่ายเฉพาะรอบที่ไม่มีวันลาหรือหยุดงาน)
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {[
                  {
                    label: 'ค่าโทรศัพท์ วิคที่ 2 (บาท)',
                    key: 'phoneAllowance' as const,
                    step: '1',
                  },
                  {
                    label: 'เบี้ยขยัน วิคที่ 2 ไม่มีวันลา/หยุด (บาท)',
                    key: 'diligenceBonus' as const,
                    step: '1',
                  },
                ].map((field) => (
                  <div
                    key={field.key}
                    className="bg-blue-50/40 rounded-xl p-3 border border-blue-200/60"
                  >
                    <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                      {field.label}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={field.step}
                      disabled={!canEdit}
                      value={draftConfig[field.key]}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          [field.key]: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-extrabold text-slate-900 bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:border-blue-500 disabled:bg-slate-100"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Card 2: Incentive Multipliers (Solo / With Helper / Helper View) & Closing 100% Tiers */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Incentive Multiplier Rules */}
            <div className="xl:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  เกณฑ์ตัวคูณ Incentive (แยกมี/ไม่มีเด็กรถ)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  ตั้งขั้นต่ำยอดส่งและตัวคูณแยกตามลักษณะการออกวิ่ง (Incentive = ยอดส่ง × ตัวคูณ)
                </p>
              </div>

              <div className="space-y-3">
                {/* Solo driver */}
                <div className="p-3.5 rounded-xl bg-blue-50/50 border border-blue-200/70 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-blue-900">
                    <User className="w-3.5 h-3.5" />
                    กรณีคนขับวิ่งคนเดียว (ไม่มีเด็กรถ)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ยอดส่งขั้นต่ำ (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!canEdit}
                        value={draftConfig.soloMinPacksForIncentive}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            soloMinPacksForIncentive: Math.max(0, Math.round(Number(e.target.value) || 0)),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ตัวคูณ (บาท/แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.05"
                        disabled={!canEdit}
                        value={draftConfig.soloDriverMultiplier}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            soloDriverMultiplier: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* With helper */}
                <div className="p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/70 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                    <Users className="w-3.5 h-3.5" />
                    กรณีคนขับออกวิ่งคู่ (มีเด็กรถ)
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ยอดส่งขั้นต่ำ (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!canEdit}
                        value={draftConfig.withHelperMinPacksForIncentive}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            withHelperMinPacksForIncentive: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ตัวคูณคนขับ (บาท/แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.05"
                        disabled={!canEdit}
                        value={draftConfig.withHelperDriverMultiplier}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            withHelperDriverMultiplier: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Helper share */}
                <div className="p-3.5 rounded-xl bg-amber-50/50 border border-amber-200/70 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900">
                    <User className="w-3.5 h-3.5" />
                    กรณีดูรายงานฝั่งเด็กติดรถ
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ยอดส่งขั้นต่ำ (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={!canEdit}
                        value={draftConfig.helperMinPacksForIncentive}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            helperMinPacksForIncentive: Math.max(
                              0,
                              Math.round(Number(e.target.value) || 0)
                            ),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ตัวคูณเด็กรถ (บาท/แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.05"
                        disabled={!canEdit}
                        value={draftConfig.helperMultiplier}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            helperMultiplier: Math.max(0, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-bold bg-white border border-slate-200 rounded-lg tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Closing 100% Tier Table */}
            <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    ตารางขั้นบันไดค่าปิด 100% (รถคอก)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    จ่ายโบนัสเมื่อ % จัดส่งครบ 100% โดยเทียบจำนวนแพ็คที่ส่งได้ตามขั้นบันไดด้านล่าง
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1">
                    <span className="text-[11px] font-bold text-slate-600">ขั้นต่ำรับค่าปิด 100%:</span>
                    <input
                      type="number"
                      min={0}
                      disabled={!canEdit}
                      value={draftConfig.minPacksForClosing100}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({
                          ...prev,
                          minPacksForClosing100: Math.max(0, Math.round(Number(e.target.value) || 0)),
                        }))
                      }
                      className="w-16 px-1.5 py-0.5 text-xs font-extrabold text-right bg-white border border-slate-200 rounded tabular-nums"
                    />
                    <span className="text-[11px] text-slate-500">แพ็ค</span>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={handleAddClosingTier}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs font-bold transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      เพิ่มขั้น
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="bg-amber-100/80 text-slate-800 font-extrabold border-b border-slate-200">
                      <th className="px-3 py-2 text-left">จำนวนแพ็คขั้นต่ำ (≥)</th>
                      <th className="px-3 py-2 text-right">ค่าปิด 100% (บาท)</th>
                      <th className="px-3 py-2 text-left">คำอธิบาย / ช่วงแพ็ค</th>
                      {canEdit && <th className="px-3 py-2 text-center w-[60px]">ลบ</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftConfig.closing100Tiers.map((tier) => (
                      <tr key={tier.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min={0}
                            disabled={!canEdit}
                            value={tier.minPacks}
                            onChange={(e) =>
                              handleUpdateClosingTier(tier.id, 'minPacks', e.target.value)
                            }
                            className="w-28 px-2.5 py-1.5 text-xs font-bold bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500"
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="5"
                            disabled={!canEdit}
                            value={tier.bonus}
                            onChange={(e) =>
                              handleUpdateClosingTier(tier.id, 'bonus', e.target.value)
                            }
                            className="w-28 px-2.5 py-1.5 text-xs font-extrabold text-right text-emerald-700 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={tier.note || ''}
                            onChange={(e) =>
                              handleUpdateClosingTier(tier.id, 'note', e.target.value)
                            }
                            placeholder="เช่น 400 - 449 แพ็ค"
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-500"
                          />
                        </td>
                        {canEdit && (
                          <td className="px-3 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteClosingTier(tier.id)}
                              disabled={draftConfig.closing100Tiers.length <= 1}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition disabled:opacity-30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Card 2.5: Pre-Order Sales Cumulative Trip Allowance Rules (Driver & Helper) */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  เกณฑ์เบี้ยเลี้ยงงานเซลล์ Pre-Order (บวกสะสมตามจำนวนเที่ยว/วัน)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  นับจำนวนเที่ยวจากแถวรายการประเภท &quot;เซลล์ Pre-Order&quot; ในใบบันทึกค่าใช้จ่ายคนขับ · คิดเฉพาะเบี้ยเลี้ยงตามเที่ยว แยกจากตัวคูณ Incentive และค่าปิด 100% ของงานออนไลน์
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setDraftConfig((prev) => ({
                      ...prev,
                      preOrderHelperAllowance: { ...prev.preOrderDriverAllowance },
                    }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold transition shrink-0 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  คัดลอกเรทคนขับไปฝั่งเด็กรถ
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Driver Pre-Order Tiers */}
              <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-200/70 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-blue-900">
                  <User className="w-4 h-4" />
                  เรทฝั่งพนักงานขับรถ (บาท/เที่ยว)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(
                    [
                      { key: 'trip1', label: 'เที่ยวที่ 1' },
                      { key: 'trip2', label: 'เที่ยวที่ 2' },
                      { key: 'trip3', label: 'เที่ยวที่ 3' },
                      { key: 'trip4Plus', label: 'เที่ยวที่ 4 ขึ้นไป' },
                    ] as const
                  ).map((tierField) => (
                    <div key={tierField.key}>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        {tierField.label}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="10"
                        disabled={!canEdit}
                        value={draftConfig.preOrderDriverAllowance[tierField.key]}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            preOrderDriverAllowance: {
                              ...prev.preOrderDriverAllowance,
                              [tierField.key]: Math.max(0, Number(e.target.value) || 0),
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-extrabold text-right bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                    </div>
                  ))}
                </div>
                <div className="rounded-lg bg-white/85 border border-blue-100 px-3 py-2 text-[11px] text-slate-700 tabular-nums">
                  <span className="font-bold text-blue-900 mr-1.5">ตัวอย่างสะสม/วัน:</span>
                  {[1, 2, 3, 4, 5].map((n, i) => (
                    <span key={n}>
                      {i > 0 ? ' · ' : ''}
                      <span className="font-semibold">{n} เที่ยว</span> ={' '}
                      <span className="font-extrabold text-blue-700">
                        {calculatePreOrderTripAllowance(n, draftConfig.preOrderDriverAllowance).toLocaleString()} ฿
                      </span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Helper Pre-Order Tiers */}
              <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-200/70 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900">
                  <Users className="w-4 h-4" />
                  เรทฝั่งเด็กติดรถ — ตั้งค่าแยกเองได้ (บาท/เที่ยว)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {(
                    [
                      { key: 'trip1', label: 'เที่ยวที่ 1' },
                      { key: 'trip2', label: 'เที่ยวที่ 2' },
                      { key: 'trip3', label: 'เที่ยวที่ 3' },
                      { key: 'trip4Plus', label: 'เที่ยวที่ 4 ขึ้นไป' },
                    ] as const
                  ).map((tierField) => (
                    <div key={tierField.key}>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        {tierField.label}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="10"
                        disabled={!canEdit}
                        value={draftConfig.preOrderHelperAllowance[tierField.key]}
                        onChange={(e) =>
                          setDraftConfig((prev) => ({
                            ...prev,
                            preOrderHelperAllowance: {
                              ...prev.preOrderHelperAllowance,
                              [tierField.key]: Math.max(0, Number(e.target.value) || 0),
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-sm font-extrabold text-right bg-white border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                      />
                    </div>
                  ))}
                </div>
                <div className="rounded-lg bg-white/85 border border-amber-100 px-3 py-2 text-[11px] text-slate-700 tabular-nums">
                  <span className="font-bold text-amber-900 mr-1.5">ตัวอย่างสะสม/วัน:</span>
                  {[1, 2, 3, 4, 5].map((n, i) => (
                    <span key={n}>
                      {i > 0 ? ' · ' : ''}
                      <span className="font-semibold">{n} เที่ยว</span> ={' '}
                      <span className="font-extrabold text-amber-700">
                        {calculatePreOrderTripAllowance(n, draftConfig.preOrderHelperAllowance).toLocaleString()} ฿
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Daily PTT Diesel Fuel Price History & Backfill */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Fuel className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    ราคาน้ำมันดีเซล ปตท. รายวัน (ดึงอัตโนมัติ & แก้ไขย้อนหลัง)
                  </h3>
                  <p className="text-xs text-slate-500">
                    ระบบจะดึงราคาน้ำมันดีเซล ปตท. ประจำวันมาบันทึกเก็บไว้ เพื่อใช้คำนวณค่าน้ำมันตามราคาจริงของแต่ละวัน
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleFetchTodayFuelPrice(true, false)}
                disabled={isFetchingFuel}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition shadow-xs disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFetchingFuel ? 'animate-spin' : ''}`} />
                {isFetchingFuel ? 'กำลังดึงราคา ปตท....' : 'ดึงราคาดีเซล ปตท. วันนี้อัตโนมัติ'}
              </button>
            </div>

            {/* Manual Fuel Price Backfill Form */}
            {canEdit && (
              <form
                onSubmit={(e) => void handleSaveManualFuelPrice(e)}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-slate-50 p-3.5 rounded-xl border border-slate-200/70"
              >
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    วันที่ (เพิ่ม/แก้ย้อนหลัง)
                  </label>
                  <input
                    type="date"
                    value={fuelDateInput}
                    onChange={(e) => setFuelDateInput(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    ชนิดน้ำมัน
                  </label>
                  <input
                    type="text"
                    value={fuelTypeInput}
                    onChange={(e) => setFuelTypeInput(e.target.value)}
                    placeholder="ดีเซล (ปตท.)"
                    className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    ราคา (บาท/ลิตร)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={10}
                    max={150}
                    value={fuelPriceInput}
                    onChange={(e) => setFuelPriceInput(e.target.value)}
                    placeholder="เช่น 32.94"
                    required
                    className="w-full px-3 py-2 text-xs font-extrabold tabular-nums bg-white border border-slate-200 rounded-xl"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
                  >
                    <Save className="w-3.5 h-3.5" />
                    บันทึกราคา
                  </button>
                </div>
              </form>
            )}

            {/* Historical Daily Fuel Prices Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[340px] overflow-y-auto">
              <table className="w-full text-xs border-collapse tabular-nums">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-700 font-bold">
                  <tr>
                    <th className="px-3 py-2.5 text-left">วันที่</th>
                    <th className="px-3 py-2.5 text-left">ชนิดน้ำมัน</th>
                    <th className="px-3 py-2.5 text-right">ราคา (บาท/ลิตร)</th>
                    <th className="px-3 py-2.5 text-left">แหล่งที่มา</th>
                    {canEdit && <th className="px-3 py-2.5 text-center w-[100px]">จัดการ</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fuelPrices.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 5 : 4}
                        className="px-4 py-8 text-center text-slate-400"
                      >
                        ยังไม่มีประวัติราคาน้ำมันรายวัน — กดปุ่ม "ดึงราคาดีเซล ปตท. วันนี้อัตโนมัติ" หรือบันทึกด้านบน
                      </td>
                    </tr>
                  ) : (
                    fuelPrices.map((f) => (
                      <tr key={f.priceDate} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-bold text-slate-900">
                          {formatDateDDMMYYYY(f.priceDate)}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{f.fuelType}</td>
                        <td className="px-3 py-2 text-right font-extrabold text-amber-700">
                          {f.pricePerLiter.toFixed(2)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              f.isManualOverride
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {f.isManualOverride ? 'แก้ไขด้วยตนเอง' : f.source}
                          </span>
                        </td>
                        {canEdit && (
                          <td className="px-3 py-2 text-center">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setFuelDateInput(f.priceDate);
                                  setFuelPriceInput(String(f.pricePerLiter));
                                  setFuelTypeInput(f.fuelType);
                                }}
                                className="p-1 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50"
                                title="แก้ไขราคานี้"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteFuelPrice(f.priceDate)}
                                className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                title="ลบรายการนี้"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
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

      {/* =================================================================== */}
      {/* MODAL: Edit Row / Toggle Day Off (Black Highlight) — Sidebar-Safe   */}
      {/* =================================================================== */}
      {modalForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  {isAddingDayOffModal
                    ? 'เพิ่มวันหยุด / บันทึกข้อมูลรายวัน'
                    : `แก้ไขข้อมูลวันที่ ${formatDateDDMMYYYY(modalForm.tripDate)} — ${modalForm.personName}`}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  การปรับแก้ในหน้าต่างนี้มีผลเฉพาะตารางค่าเที่ยวรถบริษัท ไม่กระทบข้อมูลต้นฉบับของคนขับ
                </p>
              </div>
              <button
                type="button"
                onClick={closeRowModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {isAddingDayOffModal && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">วันที่</label>
                    <input
                      type="date"
                      value={modalForm.tripDate}
                      onChange={(e) =>
                        setModalForm((prev) => (prev ? { ...prev, tripDate: e.target.value } : prev))
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">บทบาท</label>
                    <select
                      value={modalForm.personRole}
                      onChange={(e) =>
                        setModalForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                personRole: e.target.value as CompanyTripPersonRole,
                              }
                            : prev
                        )
                      }
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="driver">พนักงานขับรถ</option>
                      <option value="helper">เด็กติดรถ</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      ชื่อผู้เดินทาง
                    </label>
                    <input
                      type="text"
                      list="company-traveler-datalist"
                      value={modalForm.personName}
                      onChange={(e) =>
                        setModalForm((prev) =>
                          prev ? { ...prev, personName: e.target.value } : prev
                        )
                      }
                      placeholder="เลือกหรือพิมพ์ชื่อพนักงาน"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    />
                    <datalist id="company-traveler-datalist">
                      {(modalForm.personRole === 'helper'
                        ? travelerDirectory.helpers
                        : travelerDirectory.drivers
                      ).map((opt) => (
                        <option key={opt.name} value={opt.name} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}

              {/* Day Off Black-Highlight Toggle */}
              <div
                className={`rounded-xl p-4 border transition ${
                  modalForm.isDayOff
                    ? 'bg-zinc-950 text-white border-zinc-800'
                    : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <Moon
                      className={`w-4 h-4 ${
                        modalForm.isDayOff ? 'text-amber-400' : 'text-slate-500'
                      }`}
                    />
                    <div>
                      <div className="font-extrabold">
                        ตั้งเป็นวันหยุด / ลางาน (ไฮไลท์แถวสีดำทั้งแถว)
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 ${
                          modalForm.isDayOff ? 'text-zinc-300' : 'text-slate-500'
                        }`}
                      >
                        แถวนี้จะแสดงพื้นหลังสีดำตัวอักษรสีขาว ไม่นับรวมในค่าเฉลี่ย และสรุปไว้ในหมายเหตุท้ายใบ
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={modalForm.isDayOff}
                    onChange={(e) =>
                      setModalForm((prev) =>
                        prev ? { ...prev, isDayOff: e.target.checked } : prev
                      )
                    }
                    className="w-5 h-5 rounded accent-amber-500"
                  />
                </label>

                {modalForm.isDayOff && (
                  <div className="mt-3 pt-3 border-t border-zinc-800 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {DAY_OFF_QUICK_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() =>
                            setModalForm((prev) =>
                              prev ? { ...prev, dayOffReason: reason, note: reason } : prev
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                            modalForm.dayOffReason === reason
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
                      value={modalForm.dayOffReason}
                      onChange={(e) =>
                        setModalForm((prev) =>
                          prev ? { ...prev, dayOffReason: e.target.value } : prev
                        )
                      }
                      placeholder="ระบุเหตุผลการหยุดงาน เช่น ลาป่วย, วันหยุดประจำสัปดาห์..."
                      className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-xl text-white placeholder-zinc-400"
                    />
                  </div>
                )}
              </div>

              {/* Manual Overrides (shown when NOT day off) */}
              {!modalForm.isDayOff && (
                <div className="space-y-3">
                  <div className="text-[11px] font-bold text-slate-500">
                    ช่องที่เว้นว่างไว้ ระบบจะใช้ค่าที่ดึงคำนวณอัตโนมัติจากระบบจัดส่งและบันทึกค่าใช้จ่าย
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        หมายเหตุ
                      </label>
                      <input
                        type="text"
                        value={modalForm.note}
                        onChange={(e) =>
                          setModalForm((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                        }
                        placeholder="หมายเหตุประจำวัน..."
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ทะเบียนรถ
                      </label>
                      <input
                        type="text"
                        value={modalForm.manualVehiclePlate}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualVehiclePlate: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow?.vehiclePlate || 'เว้นว่างเพื่อใช้ค่าอัตโนมัติ'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      สถานที่
                    </label>
                    <input
                      type="text"
                      value={modalForm.manualLocation}
                      onChange={(e) =>
                        setModalForm((prev) =>
                          prev ? { ...prev, manualLocation: e.target.value } : prev
                        )
                      }
                      placeholder={editingRow?.location || 'เว้นว่างเพื่อใช้ค่าอัตโนมัติ'}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        รอบ
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualRounds}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualRounds: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.rounds) : '1'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        จำนวนจุด
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualStopCount}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualStopCount: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.stopCount) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ไมล์ไป
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualStartMileage}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualStartMileage: e.target.value } : prev
                          )
                        }
                        placeholder={
                          editingRow?.startMileage != null ? String(editingRow.startMileage) : ''
                        }
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ไมล์กลับ
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualEndMileage}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualEndMileage: e.target.value } : prev
                          )
                        }
                        placeholder={
                          editingRow?.endMileage != null ? String(editingRow.endMileage) : ''
                        }
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ค่าทางด่วน
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={modalForm.manualTollFee}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualTollFee: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.tollFee) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ค่าจอดรถ
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={modalForm.manualParkingFee}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualParkingFee: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.parkingFee) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        เบี้ยเลี้ยง (แก้ยอดทับ)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={modalForm.manualAllowanceFee}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualAllowanceFee: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.allowanceFee) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-violet-700 mb-1">
                        จำนวนเที่ยว Pre-Order (แก้ทับ)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={modalForm.manualPreOrderTrips}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualPreOrderTrips: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.preOrderTrips) : '0'}
                        className="w-full px-2.5 py-2 bg-violet-50/50 border border-violet-200 rounded-xl tabular-nums font-semibold"
                      />
                      {(() => {
                        const previewTrips =
                          modalForm.manualPreOrderTrips.trim() !== ''
                            ? Math.max(0, Math.round(Number(modalForm.manualPreOrderTrips) || 0))
                            : editingRow?.preOrderTrips || 0;
                        if (previewTrips <= 0) return null;
                        const tiers =
                          modalForm.personRole === 'helper'
                            ? config.preOrderHelperAllowance
                            : config.preOrderDriverAllowance;
                        const previewAllowance = calculatePreOrderTripAllowance(previewTrips, tiers);
                        return (
                          <p className="text-[10px] font-semibold text-violet-700 mt-1 tabular-nums">
                            คำนวณเบี้ยเลี้ยงสะสม {previewTrips} เที่ยว = {previewAllowance.toLocaleString()} บาท
                          </p>
                        );
                      })()}
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ยอดรับ (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualAcceptedPacks}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualAcceptedPacks: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.acceptedPacks) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ยอดส่ง (แพ็ค)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={modalForm.manualDeliveredPacks}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, manualDeliveredPacks: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow ? String(editingRow.deliveredPacks) : '0'}
                        className="w-full px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Helper override */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        สถานะเด็กติดรถ (มีผลต่อค่าแรงเด็กรถและตัวคูณ)
                      </label>
                      <select
                        value={modalForm.helperMode}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  helperMode: e.target.value as 'auto' | 'yes' | 'no',
                                }
                              : prev
                          )
                        }
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                      >
                        <option value="auto">
                          อัตโนมัติตามบันทึกค่าใช้จ่าย (
                          {editingRow?.hasHelper ? 'มีเด็กรถ' : 'ไม่มีเด็กรถ'})
                        </option>
                        <option value="yes">มีเด็กรถ (คิดค่าแรงเด็กรถ + ตัวคูณวิ่งคู่)</option>
                        <option value="no">ไม่มีเด็กรถ (วิ่งคนเดียว + ตัวคูณเดี่ยว)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        ชื่อเด็กติดรถ (ถ้าต้องการระบุ/แก้ไข)
                      </label>
                      <input
                        type="text"
                        value={modalForm.helperNameOverride}
                        onChange={(e) =>
                          setModalForm((prev) =>
                            prev ? { ...prev, helperNameOverride: e.target.value } : prev
                          )
                        }
                        placeholder={editingRow?.helperName || 'เว้นว่างเพื่อใช้ตามบันทึก'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                {editingRow?.hasOverride && (
                  <button
                    type="button"
                    onClick={() => void handleResetRowOverride()}
                    disabled={isSavingModal}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    คืนค่าอัตโนมัติ
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeRowModal}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveRowModal()}
                  disabled={isSavingModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition shadow-xs disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSavingModal ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CompanyTripFeesView;
