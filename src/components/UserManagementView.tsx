import React, { useEffect, useMemo, useState } from 'react';
import {
  DataScope,
  DataScopeKey,
  PermissionKey,
  RoleColorTone,
  RoleDefinition,
  SheetsConfig,
  StaffRole,
  StaffUser,
  TeamGroup,
  UserPermissionOverrides,
  WarehouseRecord,
} from '../types';
import {
  DEFAULT_WAREHOUSE_ID,
  getWarehouseById,
  getWarehouseColorOption,
  loadLocalWarehouses,
  normalizeWarehouseId,
  saveUserWarehouseAssignment,
  syncUserWarehouseAssignmentToCloud,
} from '../services/warehouseService';
import { computeAuditDiff, logAuditEvent } from '../services/auditLogger';
import {
  Users,
  UserPlus,
  Shield,
  CheckCircle2,
  X,
  Edit2,
  RefreshCw,
  Phone,
  Mail,
  Calendar,
  Lock,
  Search,
  Copy,
  Trash2,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Plus,
  AlertCircle,
  UploadCloud,
  RotateCcw,
  Warehouse,
  Globe2,
  Building2,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { UserAvatar } from './UserAvatar';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';
import { ConfirmModal } from './ConfirmModal';
import {
  ROLES_TAB_NAME,
  USERS_TAB_NAME,
  deleteRoleFromSheet,
  fetchRolesFromSheets,
  fetchUsersFromSheets,
  saveRoleToSheet,
  saveUserToSheet,
  syncAllRolesToSheet,
} from '../services/googleSheets';
import {
  ALL_PERMISSION_KEYS,
  ROLE_COLOR_OPTIONS,
  TEAM_GROUP_OPTIONS,
  computeEffectiveAccess,
  countActiveUserManagers,
  formatRoleShortName,
  getDataScope,
  getDefaultRoleTemplate,
  getRoleColorStyle,
  getSalesDivisionLabel,
  getScopedTeamMembers,
  getTeamGroupLabel,
  getUserSalesDivision,
  getUserWarehouseAccess,
  isSupervisorOrAbove,
  isTeamSupervisorRole,
  mergeRolesWithDefaults,
  normalizeUserOverridesAgainstRole,
  resolveRoleDefinition,
  sanitizeAllowedWarehouseIds,
  sanitizeSecondaryRoles,
} from '../services/permissions';

interface UserManagementViewProps {
  staffList: StaffUser[];
  onUpdateStaffList: (users: StaffUser[]) => void;
  roleList: RoleDefinition[];
  onUpdateRoleList: (roles: RoleDefinition[]) => void;
  currentUser: StaffUser;
  sheetsConfig: SheetsConfig;
  warehouses?: WarehouseRecord[];
  onShowToast: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

type ActiveSubTab = 'users' | 'roles';

export const UserManagementView: React.FC<UserManagementViewProps> = ({
  staffList,
  onUpdateStaffList,
  roleList,
  onUpdateRoleList,
  currentUser,
  sheetsConfig,
  warehouses: warehousesProp,
  onShowToast,
}) => {
  const [subTab, setSubTab] = useState<ActiveSubTab>('users');
  const [isSyncing, setIsSyncing] = useState(false);

  const warehouses = useMemo(
    () => (warehousesProp && warehousesProp.length > 0 ? warehousesProp : loadLocalWarehouses()),
    [warehousesProp]
  );

  // Users tab state
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('all');
  const [userWarehouseFilter, setUserWarehouseFilter] = useState<string>('all');
  const [isUserFormOpen, setIsUserFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [showUserOverrides, setShowUserOverrides] = useState(false);

  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState<StaffRole>('sales_preorder');
  const [formSecondaryRoles, setFormSecondaryRoles] = useState<StaffRole[]>([]);
  const [formTeamGroup, setFormTeamGroup] = useState<TeamGroup>('sales');
  const [formWarehouseId, setFormWarehouseId] = useState<string>(DEFAULT_WAREHOUSE_ID);
  const [formPhone, setFormPhone] = useState('');
  const [formPosition, setFormPosition] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive'>('active');
  const [formOverrides, setFormOverrides] = useState<UserPermissionOverrides | undefined>(undefined);
  const [formWarehouseAccessMode, setFormWarehouseAccessMode] = useState<'single' | 'multi' | 'all'>('single');

  // Roles tab state
  const [isRoleFormOpen, setIsRoleFormOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDefinition | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDescription, setRoleDescription] = useState('');
  const [roleColor, setRoleColor] = useState<RoleColorTone>('blue');
  const [roleBaseTeam, setRoleBaseTeam] = useState<TeamGroup>('general');
  const [rolePermissions, setRolePermissions] = useState<PermissionKey[]>([]);
  const [roleScopes, setRoleScopes] = useState<Record<DataScopeKey, DataScope>>({
    sales: 'own',
    expenses: 'own',
  });
  const [roleToDelete, setRoleToDelete] = useState<RoleDefinition | null>(null);

  const normalizedRoles = useMemo(() => mergeRolesWithDefaults(roleList), [roleList]);

  const isTeamScopedManager = useMemo(() => {
    const scope = getDataScope(currentUser, 'sales', normalizedRoles);
    return scope === 'team' || isTeamSupervisorRole(currentUser.role);
  }, [currentUser, normalizedRoles]);

  const managerDivision = useMemo(() => getUserSalesDivision(currentUser), [currentUser]);
  const managerDivisionLabel = useMemo(
    () => getSalesDivisionLabel(managerDivision),
    [managerDivision]
  );

  // Guardrail: team-scoped supervisors only see/manage accounts within their own division
  const visibleStaffPool = useMemo(() => {
    if (!isTeamScopedManager) return staffList;
    return getScopedTeamMembers(currentUser, staffList, 'sales', normalizedRoles);
  }, [isTeamScopedManager, currentUser, staffList, normalizedRoles]);

  const assignableRoles = useMemo(() => {
    if (!isTeamScopedManager) return normalizedRoles;
    if (managerDivision) {
      const divRoles = normalizedRoles.filter(
        (r) => getUserSalesDivision(r.id) === managerDivision
      );
      if (divRoles.length > 0) return divRoles;
    }
    const myRole = resolveRoleDefinition(currentUser.role, normalizedRoles);
    return [myRole];
  }, [isTeamScopedManager, managerDivision, normalizedRoles, currentUser.role]);

  // Force team-scoped managers onto the Users sub-tab (global Role templates are Admin/Manager/Company Supervisor only)
  useEffect(() => {
    if (isTeamScopedManager && subTab === 'roles') {
      setSubTab('users');
    }
  }, [isTeamScopedManager, subTab]);

  const roleUsageCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of staffList) {
      const def = resolveRoleDefinition(u.role, normalizedRoles);
      counts.set(def.id, (counts.get(def.id) || 0) + 1);
      for (const secId of sanitizeSecondaryRoles(u.secondaryRoles, def.id)) {
        const secDef = resolveRoleDefinition(secId, normalizedRoles);
        if (secDef.id !== def.id) {
          counts.set(secDef.id, (counts.get(secDef.id) || 0) + 1);
        }
      }
    }
    return counts;
  }, [staffList, normalizedRoles]);

  const filteredStaffList = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return visibleStaffPool.filter((u) => {
      const roleDef = resolveRoleDefinition(u.role, normalizedRoles);
      const secDefs = sanitizeSecondaryRoles(u.secondaryRoles, roleDef.id).map((id) =>
        resolveRoleDefinition(id, normalizedRoles)
      );
      if (
        userRoleFilter !== 'all' &&
        roleDef.id !== userRoleFilter &&
        !secDefs.some((sd) => sd.id === userRoleFilter)
      ) {
        return false;
      }
      const userWhId = normalizeWarehouseId(u.warehouseId);
      const whAccess = getUserWarehouseAccess(
        u,
        normalizedRoles,
        warehouses.map((w) => w.id)
      );
      if (userWarehouseFilter !== 'all') {
        const matchesPrimary = userWhId === userWarehouseFilter;
        const matchesMulti =
          whAccess.mode === 'multi' &&
          Array.isArray(whAccess.allowedIds) &&
          whAccess.allowedIds.includes(userWarehouseFilter);
        if (!matchesPrimary && !matchesMulti) {
          return false;
        }
      }
      if (!q) return true;
      const whObj = getWarehouseById(warehouses, userWhId);
      const extraWhNames =
        whAccess.mode === 'multi' && whAccess.allowedIds
          ? whAccess.allowedIds.map((id) => getWarehouseById(warehouses, id).name)
          : [];
      const hay = [
        u.name,
        u.email,
        u.phone,
        u.position,
        roleDef.name,
        whObj.name,
        whObj.code,
        ...extraWhNames,
        ...secDefs.map((sd) => sd.name),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [visibleStaffPool, userSearch, userRoleFilter, userWarehouseFilter, warehouses, normalizedRoles]);

  const selectedFormRoleDef = useMemo(
    () => resolveRoleDefinition(formRole, normalizedRoles),
    [formRole, normalizedRoles]
  );

  const selectedFormSecondaryRoleDefs = useMemo(
    () =>
      sanitizeSecondaryRoles(formSecondaryRoles, selectedFormRoleDef.id).map((id) =>
        resolveRoleDefinition(id, normalizedRoles)
      ),
    [formSecondaryRoles, selectedFormRoleDef.id, normalizedRoles]
  );

  const combinedFormBaseRoleDef = useMemo<RoleDefinition>(() => {
    if (selectedFormSecondaryRoleDefs.length === 0) return selectedFormRoleDef;
    const permSet = new Set<PermissionKey>(selectedFormRoleDef.permissions);
    const scopeRank: Record<DataScope, number> = { own: 1, team: 2, all: 3 };
    let salesScope = selectedFormRoleDef.scopes.sales;
    let expensesScope = selectedFormRoleDef.scopes.expenses;
    for (const sec of selectedFormSecondaryRoleDefs) {
      sec.permissions.forEach((p) => permSet.add(p));
      if (scopeRank[sec.scopes.sales] > scopeRank[salesScope]) salesScope = sec.scopes.sales;
      if (scopeRank[sec.scopes.expenses] > scopeRank[expensesScope]) {
        expensesScope = sec.scopes.expenses;
      }
    }
    return {
      ...selectedFormRoleDef,
      permissions: ALL_PERMISSION_KEYS.filter((k) => permSet.has(k)),
      scopes: { sales: salesScope, expenses: expensesScope },
    };
  }, [selectedFormRoleDef, selectedFormSecondaryRoleDefs]);

  const isFormTargetSupervisorOrAbove = useMemo(
    () =>
      isSupervisorOrAbove(selectedFormRoleDef, normalizedRoles) ||
      selectedFormSecondaryRoleDefs.some((r) => isSupervisorOrAbove(r, normalizedRoles)),
    [selectedFormRoleDef, selectedFormSecondaryRoleDefs, normalizedRoles]
  );

  const formSelectedAllowedWarehouses = useMemo<string[]>(() => {
    const primary = normalizeWarehouseId(formWarehouseId);
    const raw = sanitizeAllowedWarehouseIds(formOverrides?.allowedWarehouseIds);
    return Array.from(new Set<string>([primary, ...raw]));
  }, [formWarehouseId, formOverrides?.allowedWarehouseIds]);

  const formHasAllWarehousePermission = useMemo(() => {
    if (selectedFormRoleDef.id === 'admin') return true;
    const baseHas = combinedFormBaseRoleDef.permissions.includes('warehouses:switch_all');
    const granted = (formOverrides?.grant || []).includes('warehouses:switch_all');
    const revoked = (formOverrides?.revoke || []).includes('warehouses:switch_all');
    return (baseHas && !revoked) || granted;
  }, [selectedFormRoleDef.id, combinedFormBaseRoleDef.permissions, formOverrides]);

  // Keep formWarehouseAccessMode synced if user toggles warehouses:switch_all inside the Permission Matrix
  useEffect(() => {
    if (!isUserFormOpen) return;
    if (formHasAllWarehousePermission && formWarehouseAccessMode !== 'all') {
      setFormWarehouseAccessMode('all');
    } else if (!formHasAllWarehousePermission && formWarehouseAccessMode === 'all') {
      const hasExtra =
        sanitizeAllowedWarehouseIds(formOverrides?.allowedWarehouseIds).filter(
          (id) => id !== normalizeWarehouseId(formWarehouseId)
        ).length > 0;
      setFormWarehouseAccessMode(hasExtra ? 'multi' : 'single');
    }
  }, [
    isUserFormOpen,
    formHasAllWarehousePermission,
    formWarehouseAccessMode,
    formOverrides?.allowedWarehouseIds,
    formWarehouseId,
  ]);

  // Close open edit modal on Escape key
  useEffect(() => {
    if (!isUserFormOpen && !isRoleFormOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isSyncing) return;
      if (isUserFormOpen) {
        setIsUserFormOpen(false);
        setEditingUser(null);
      } else if (isRoleFormOpen) {
        setIsRoleFormOpen(false);
        setEditingRole(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isUserFormOpen, isRoleFormOpen, isSyncing]);

  // ============================================================
  // User Form Handlers
  // ============================================================

  const handleStartAddUser = () => {
    const defaultRoleId =
      isTeamScopedManager && managerDivision === 'motorcycle'
        ? 'sales_motorcycle'
        : 'sales_preorder';
    const defaultRole = resolveRoleDefinition(defaultRoleId, normalizedRoles);
    setEditingUser(null);
    setFormEmail('');
    setFormName('');
    setFormRole(defaultRole.id);
    setFormSecondaryRoles([]);
    setFormTeamGroup(defaultRole.baseTeam);
    setFormWarehouseId(normalizeWarehouseId(currentUser.warehouseId));
    setFormPhone('');
    setFormPosition('');
    setFormPassword('');
    setFormStatus('active');
    setFormOverrides(undefined);
    setFormWarehouseAccessMode(
      defaultRole.id === 'admin' || defaultRole.permissions.includes('warehouses:switch_all')
        ? 'all'
        : 'single'
    );
    setShowUserOverrides(false);
    setIsUserFormOpen(true);
    setSubTab('users');
  };

  const handleStartEditUser = (user: StaffUser) => {
    const roleDef = resolveRoleDefinition(user.role, normalizedRoles);
    const cleanedSecondary = sanitizeSecondaryRoles(user.secondaryRoles, roleDef.id);
    const combinedPerms = new Set<PermissionKey>(roleDef.permissions);
    cleanedSecondary.forEach((secId) => {
      resolveRoleDefinition(secId, normalizedRoles).permissions.forEach((p) => combinedPerms.add(p));
    });
    const tempCombinedRole: RoleDefinition = {
      ...roleDef,
      permissions: ALL_PERMISSION_KEYS.filter((k) => combinedPerms.has(k)),
    };
    const cleanedOverrides = normalizeUserOverridesAgainstRole(
      user.permissionOverrides,
      tempCombinedRole
    );
    const whAccess = getUserWarehouseAccess(
      user,
      normalizedRoles,
      warehouses.map((w) => w.id)
    );
    setEditingUser(user);
    setFormEmail(user.email);
    setFormName(user.name);
    setFormRole(roleDef.id);
    setFormSecondaryRoles(cleanedSecondary);
    setFormTeamGroup(user.teamGroup || roleDef.baseTeam);
    setFormWarehouseId(normalizeWarehouseId(user.warehouseId));
    setFormPhone(user.phone || '');
    setFormPosition(user.position || '');
    setFormPassword(user.password || '');
    setFormStatus(user.status || 'active');
    setFormOverrides(cleanedOverrides);
    setFormWarehouseAccessMode(whAccess.mode);
    setShowUserOverrides(Boolean(cleanedOverrides));
    setIsUserFormOpen(true);
  };

  const handleFormRoleChange = (nextRoleId: string) => {
    const prevRoleDef = resolveRoleDefinition(formRole, normalizedRoles);
    const nextRoleDef = resolveRoleDefinition(nextRoleId, normalizedRoles);
    const nextSecondary = sanitizeSecondaryRoles(formSecondaryRoles, nextRoleDef.id);
    const nextIsSup =
      isSupervisorOrAbove(nextRoleDef, normalizedRoles) ||
      nextSecondary.some((id) =>
        isSupervisorOrAbove(resolveRoleDefinition(id, normalizedRoles), normalizedRoles)
      );

    setFormRole(nextRoleDef.id);
    setFormSecondaryRoles(nextSecondary);
    if (!editingUser || formTeamGroup === prevRoleDef.baseTeam) {
      setFormTeamGroup(nextRoleDef.baseTeam);
    }

    setFormOverrides((prev) => {
      const base = prev ? { ...prev } : undefined;
      if (base && !nextIsSup) {
        delete base.allowedWarehouseIds;
        if (base.grant) {
          base.grant = base.grant.filter((p) => p !== 'warehouses:switch_all');
        }
      }
      return normalizeUserOverridesAgainstRole(base, nextRoleDef);
    });

    if (nextRoleDef.id === 'admin' || nextRoleDef.permissions.includes('warehouses:switch_all')) {
      setFormWarehouseAccessMode('all');
    } else if (!nextIsSup) {
      setFormWarehouseAccessMode('single');
    }
  };

  const handleToggleSecondaryRole = (roleId: string) => {
    if (roleId === formRole) return;
    setFormSecondaryRoles((prev) => {
      const exists = prev.some((r) => r.toLowerCase() === roleId.toLowerCase());
      if (exists) {
        return prev.filter((r) => r.toLowerCase() !== roleId.toLowerCase());
      }
      return sanitizeSecondaryRoles([...prev, roleId], formRole);
    });
  };

  const handleChangeWarehouseAccessMode = (mode: 'single' | 'multi' | 'all') => {
    if (selectedFormRoleDef.id === 'admin' || isTeamScopedManager || !isFormTargetSupervisorOrAbove) {
      return;
    }
    const primary = normalizeWarehouseId(formWarehouseId);
    const baseHasSwitchAll = combinedFormBaseRoleDef.permissions.includes('warehouses:switch_all');
    const prevGrant = (formOverrides?.grant || []).filter((p) => p !== 'warehouses:switch_all');
    const prevRevoke = (formOverrides?.revoke || []).filter((p) => p !== 'warehouses:switch_all');

    setFormWarehouseAccessMode(mode);

    if (mode === 'all') {
      const nextGrant = baseHasSwitchAll ? prevGrant : [...prevGrant, 'warehouses:switch_all' as PermissionKey];
      const nextOverrides = normalizeUserOverridesAgainstRole(
        {
          grant: nextGrant,
          revoke: prevRevoke,
          scopes: formOverrides?.scopes,
          allowedWarehouseIds: undefined,
        },
        combinedFormBaseRoleDef
      );
      setFormOverrides(nextOverrides);
      return;
    }

    const nextRevoke = baseHasSwitchAll
      ? [...prevRevoke, 'warehouses:switch_all' as PermissionKey]
      : prevRevoke;

    if (mode === 'single') {
      const nextOverrides = normalizeUserOverridesAgainstRole(
        {
          grant: prevGrant,
          revoke: nextRevoke,
          scopes: formOverrides?.scopes,
          allowedWarehouseIds: undefined,
        },
        combinedFormBaseRoleDef
      );
      setFormOverrides(nextOverrides);
      return;
    }

    // mode === 'multi'
    const existingExtra = sanitizeAllowedWarehouseIds(formOverrides?.allowedWarehouseIds).filter(
      (id) => id !== primary
    );
    const nextAllowed = existingExtra.length > 0 ? [primary, ...existingExtra] : [primary];
    const nextOverrides = normalizeUserOverridesAgainstRole(
      {
        grant: prevGrant,
        revoke: nextRevoke,
        scopes: formOverrides?.scopes,
        allowedWarehouseIds: nextAllowed,
      },
      combinedFormBaseRoleDef
    );
    setFormOverrides(nextOverrides);
  };

  const handleToggleAllowedWarehouse = (warehouseId: string) => {
    if (selectedFormRoleDef.id === 'admin' || isTeamScopedManager || !isFormTargetSupervisorOrAbove) {
      return;
    }
    const primary = normalizeWarehouseId(formWarehouseId);
    const targetId = normalizeWarehouseId(warehouseId);
    if (targetId === primary) return; // Primary warehouse is always included

    const currentSet = new Set<string>(formSelectedAllowedWarehouses);
    if (currentSet.has(targetId)) {
      currentSet.delete(targetId);
    } else {
      currentSet.add(targetId);
    }
    currentSet.add(primary);
    const nextIds: string[] = Array.from(currentSet);

    const baseHasSwitchAll = combinedFormBaseRoleDef.permissions.includes('warehouses:switch_all');
    const prevGrant = (formOverrides?.grant || []).filter((p) => p !== 'warehouses:switch_all');
    const prevRevoke = (formOverrides?.revoke || []).filter((p) => p !== 'warehouses:switch_all');
    const nextRevoke = baseHasSwitchAll
      ? [...prevRevoke, 'warehouses:switch_all' as PermissionKey]
      : prevRevoke;

    setFormWarehouseAccessMode('multi');
    setFormOverrides(
      normalizeUserOverridesAgainstRole(
        {
          grant: prevGrant,
          revoke: nextRevoke,
          scopes: formOverrides?.scopes,
          allowedWarehouseIds: nextIds,
        },
        combinedFormBaseRoleDef
      )
    );
  };

  const handleSelectAllActiveWarehouses = () => {
    if (selectedFormRoleDef.id === 'admin' || isTeamScopedManager || !isFormTargetSupervisorOrAbove) {
      return;
    }
    const primary = normalizeWarehouseId(formWarehouseId);
    const activeIds = warehouses
      .filter((w) => w.status === 'active' || w.id === primary)
      .map((w) => w.id);
    const nextIds = Array.from(new Set([primary, ...activeIds]));
    const baseHasSwitchAll = combinedFormBaseRoleDef.permissions.includes('warehouses:switch_all');
    const prevGrant = (formOverrides?.grant || []).filter((p) => p !== 'warehouses:switch_all');
    const prevRevoke = (formOverrides?.revoke || []).filter((p) => p !== 'warehouses:switch_all');
    const nextRevoke = baseHasSwitchAll
      ? [...prevRevoke, 'warehouses:switch_all' as PermissionKey]
      : prevRevoke;

    setFormWarehouseAccessMode('multi');
    setFormOverrides(
      normalizeUserOverridesAgainstRole(
        {
          grant: prevGrant,
          revoke: nextRevoke,
          scopes: formOverrides?.scopes,
          allowedWarehouseIds: nextIds,
        },
        combinedFormBaseRoleDef
      )
    );
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = formEmail.trim().toLowerCase();
    if (!cleanEmail) {
      onShowToast('error', 'ข้อมูลไม่ถูกต้อง', 'กรุณาระบุอีเมล');
      return;
    }
    if (!formName.trim()) {
      onShowToast('error', 'ข้อมูลไม่ถูกต้อง', 'กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    const isEdit = Boolean(editingUser);
    const roleDef = resolveRoleDefinition(formRole, normalizedRoles);
    if (isTeamScopedManager && !assignableRoles.some((r) => r.id === roleDef.id)) {
      onShowToast(
        'error',
        'ไม่มีสิทธิ์กำหนดบทบาทนี้',
        `หัวหน้างานทีม${managerDivisionLabel ? ` ${managerDivisionLabel}` : ''}สามารถกำหนดบทบาทได้เฉพาะในทีมของตนเองเท่านั้น`
      );
      return;
    }
    const cleanedSecondaryRoles = isTeamScopedManager
      ? sanitizeSecondaryRoles(editingUser?.secondaryRoles, roleDef.id)
      : sanitizeSecondaryRoles(formSecondaryRoles, roleDef.id);

    const normalizedPrimaryWh = normalizeWarehouseId(formWarehouseId);
    const preparedOverrides: UserPermissionOverrides | undefined = (() => {
      if (isTeamScopedManager) return editingUser?.permissionOverrides;
      if (!formOverrides) return undefined;
      const draft: UserPermissionOverrides = { ...formOverrides };
      if (!isFormTargetSupervisorOrAbove) {
        delete draft.allowedWarehouseIds;
      } else if (formWarehouseAccessMode === 'single') {
        delete draft.allowedWarehouseIds;
      } else if (formWarehouseAccessMode === 'multi') {
        const extraIds = sanitizeAllowedWarehouseIds(draft.allowedWarehouseIds).filter(
          (id) => id !== normalizedPrimaryWh
        );
        if (extraIds.length > 0) {
          draft.allowedWarehouseIds = [normalizedPrimaryWh, ...extraIds];
        } else {
          delete draft.allowedWarehouseIds;
        }
      } else {
        delete draft.allowedWarehouseIds;
      }
      return normalizeUserOverridesAgainstRole(draft, combinedFormBaseRoleDef);
    })();
    const cleanedOverrides = preparedOverrides;

    const userToSave: StaffUser = {
      id: isEdit ? editingUser!.id : `staff-${Date.now()}`,
      email: cleanEmail,
      name: formName.trim(),
      role: roleDef.id,
      secondaryRoles: cleanedSecondaryRoles.length > 0 ? cleanedSecondaryRoles : undefined,
      teamGroup: formTeamGroup,
      warehouseId: normalizeWarehouseId(formWarehouseId),
      phone: formPhone.trim(),
      position: formPosition.trim(),
      password: formPassword.trim() || (isEdit ? editingUser!.password : undefined),
      hasPassword: Boolean(
        formPassword.trim() || (isEdit && (editingUser!.hasPassword || editingUser!.password))
      ),
      status: formStatus,
      avatar: isEdit ? editingUser!.avatar : undefined,
      createdAt: isEdit ? editingUser!.createdAt : new Date().toISOString(),
      lastLogin: isEdit ? editingUser!.lastLogin : undefined,
      permissionOverrides: cleanedOverrides,
    };

    saveUserWarehouseAssignment(cleanEmail, userToSave.warehouseId);
    saveUserWarehouseAssignment(userToSave.id, userToSave.warehouseId);

    const duplicateEmailUser = staffList.find(
      (u) => u.id !== userToSave.id && String(u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (duplicateEmailUser) {
      onShowToast('error', 'อีเมลซ้ำ', `อีเมล ${cleanEmail} มีอยู่ในระบบแล้ว`);
      return;
    }

    const updatedList: StaffUser[] = isEdit
      ? staffList.map((u) => (u.id === userToSave.id ? userToSave : u))
      : [...staffList, userToSave];

    // Security Guardrail: ensure at least 1 active account retains `users:manage`
    if (countActiveUserManagers(updatedList, normalizedRoles) === 0) {
      onShowToast(
        'error',
        'ไม่สามารถบันทึกได้',
        'ระบบต้องมีผู้ใช้งานที่เปิดใช้งานและมีสิทธิ์จัดการผู้ใช้งานอย่างน้อย 1 บัญชีเพื่อป้องกันการล็อกระบบ'
      );
      return;
    }

    onUpdateStaffList(updatedList);
    void syncUserWarehouseAssignmentToCloud(cleanEmail, userToSave.id, userToSave.warehouseId);
    setIsUserFormOpen(false);
    setEditingUser(null);

    const secondarySummaryText =
      cleanedSecondaryRoles.length > 0
        ? ` + ${cleanedSecondaryRoles
            .map((id) => formatRoleShortName(resolveRoleDefinition(id, normalizedRoles).name))
            .join(', ')}`
        : '';

    onShowToast(
      'success',
      isEdit ? 'บันทึกข้อมูลผู้ใช้งานสำเร็จ' : 'เพิ่มผู้ใช้งานใหม่สำเร็จ',
      `${userToSave.name} · ${formatRoleShortName(roleDef.name)}${secondarySummaryText}`
    );

    logAuditEvent({
      module: 'auth',
      action: isEdit ? 'UPDATE' : 'CREATE',
      entityType: 'user',
      entityId: userToSave.id || userToSave.email,
      entityLabel: `${userToSave.name} (${userToSave.email})`,
      summary: isEdit
        ? `แก้ไขข้อมูล/สิทธิ์ผู้ใช้งาน "${userToSave.name}" (บทบาท: ${formatRoleShortName(roleDef.name)}${secondarySummaryText})`
        : `เพิ่มผู้ใช้งานใหม่ "${userToSave.name}" (${userToSave.email}) บทบาท: ${formatRoleShortName(roleDef.name)}${secondarySummaryText}`,
      changes: isEdit
        ? computeAuditDiff(editingUser as any, userToSave as any, [
            'name',
            'email',
            'role',
            'secondaryRoles',
            'status',
            'phone',
            'position',
            'teamGroup',
            'warehouseId',
            'permissionOverrides',
          ])
        : undefined,
      source: 'UserManagementView',
    });

    if (sheetsConfig?.spreadsheetId) {
      setIsSyncing(true);
      try {
        await saveUserToSheet(sheetsConfig.spreadsheetId, userToSave);
        onShowToast(
          'success',
          'ซิงค์ลง Google Sheets แล้ว',
          `อัปเดตข้อมูลและสิทธิ์ลงแท็บ "${USERS_TAB_NAME}" เรียบร้อย`
        );
      } catch (err: any) {
        console.warn('Sync user to sheet failed:', err);
        onShowToast(
          'error',
          'บันทึกในแอปแล้วแต่ซิงค์ Sheets ไม่สำเร็จ',
          err?.message || 'กรุณากดซิงค์ใหม่อีกครั้ง'
        );
      } finally {
        setIsSyncing(false);
      }
    }
  };

  // ============================================================
  // Role Template Form Handlers
  // ============================================================

  const handleStartAddRole = () => {
    setEditingRole(null);
    setRoleName('');
    setRoleDescription('');
    setRoleColor('blue');
    setRoleBaseTeam('general');
    setRolePermissions(['online_delivery:view']);
    setRoleScopes({ sales: 'own', expenses: 'own' });
    setIsRoleFormOpen(true);
    setSubTab('roles');
  };

  const handleStartEditRole = (role: RoleDefinition) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleDescription(role.description || '');
    setRoleColor(role.color || 'slate');
    setRoleBaseTeam(role.baseTeam || 'general');
    setRolePermissions([...role.permissions]);
    setRoleScopes({ ...role.scopes });
    setIsRoleFormOpen(true);
    setSubTab('roles');
  };

  const handleDuplicateRole = (role: RoleDefinition) => {
    setEditingRole(null);
    setRoleName(`${formatRoleShortName(role.name)} (สำเนา)`);
    setRoleDescription(role.description || '');
    setRoleColor(role.color || 'blue');
    setRoleBaseTeam(role.baseTeam || 'general');
    setRolePermissions([...role.permissions]);
    setRoleScopes({ ...role.scopes });
    setIsRoleFormOpen(true);
    setSubTab('roles');
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = roleName.trim();
    if (!trimmedName) {
      onShowToast('error', 'กรุณาระบุชื่อบทบาท', 'ชื่อบทบาทไม่สามารถเว้นว่างได้');
      return;
    }

    const isEdit = Boolean(editingRole);
    const isSystemAdmin = editingRole?.id === 'admin';

    const duplicateName = normalizedRoles.some(
      (r) =>
        r.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
        (!isEdit || r.id !== editingRole!.id)
    );
    if (duplicateName) {
      onShowToast('error', 'ชื่อบทบาทซ้ำ', `มีบทบาทชื่อ "${trimmedName}" อยู่ในระบบแล้ว`);
      return;
    }

    const roleId = isEdit ? editingRole!.id : `role_${Date.now()}`;
    const roleToSave: RoleDefinition = {
      id: roleId,
      name: trimmedName,
      description: roleDescription.trim(),
      color: roleColor,
      isSystem: isEdit ? Boolean(editingRole!.isSystem) : false,
      baseTeam: roleBaseTeam,
      permissions: isSystemAdmin ? [...ALL_PERMISSION_KEYS] : [...rolePermissions],
      scopes: isSystemAdmin ? { sales: 'all', expenses: 'all' } : { ...roleScopes },
      updatedAt: new Date().toISOString(),
    };

    const nextRoles = isEdit
      ? normalizedRoles.map((r) => (r.id === roleToSave.id ? roleToSave : r))
      : [...normalizedRoles, roleToSave];

    // Security Guardrail: prevent removing `users:manage` if it leaves 0 active admins
    if (countActiveUserManagers(staffList, nextRoles) === 0) {
      onShowToast(
        'error',
        'ไม่สามารถบันทึกบทบาทนี้ได้',
        'การถอดสิทธิ์จัดการผู้ใช้งานจะทำให้ไม่มีผู้ดูแลระบบเหลืออยู่ กรุณาตรวจสอบสิทธิ์ผู้ดูแลระบบก่อน'
      );
      return;
    }

    onUpdateRoleList(nextRoles);
    setIsRoleFormOpen(false);
    setEditingRole(null);

    const affectedUsers = roleUsageCountMap.get(roleToSave.id) || 0;
    onShowToast(
      'success',
      isEdit ? 'อัปเดตบทบาทสำเร็จ' : 'สร้างบทบาทใหม่สำเร็จ',
      isEdit && affectedUsers > 0
        ? `อัปเดต "${roleToSave.name}" มีผลกับผู้ใช้ ${affectedUsers} คนทันที (คงจุดที่ปรับรายบุคคลไว้)`
        : `บันทึกแม่แบบ "${roleToSave.name}" เรียบร้อยแล้ว`
    );

    logAuditEvent({
      module: 'system',
      action: isEdit ? 'UPDATE' : 'CREATE',
      entityType: 'role',
      entityId: roleToSave.id,
      entityLabel: roleToSave.name,
      summary: isEdit
        ? `แก้ไขบทบาทและสิทธิ์ "${roleToSave.name}" (${roleToSave.permissions.length} สิทธิ์)`
        : `สร้างบทบาทใหม่ "${roleToSave.name}" (${roleToSave.permissions.length} สิทธิ์)`,
      changes: isEdit
        ? computeAuditDiff(editingRole as any, roleToSave as any, ['name', 'description', 'baseTeam', 'permissions', 'scopes'])
        : undefined,
      source: 'UserManagementView',
    });

    if (sheetsConfig?.spreadsheetId) {
      setIsSyncing(true);
      try {
        await saveRoleToSheet(sheetsConfig.spreadsheetId, roleToSave, nextRoles);
        onShowToast(
          'success',
          'ซิงค์บทบาทลง Google Sheets แล้ว',
          `บันทึกข้อมูลลงแท็บ "${ROLES_TAB_NAME}" เรียบร้อย`
        );
      } catch (err: any) {
        console.warn('Sync role to sheet failed:', err);
        onShowToast(
          'error',
          'บันทึกในแอปแล้วแต่ซิงค์ Sheets ไม่สำเร็จ',
          err?.message || 'กรุณาลองซิงค์อีกครั้ง'
        );
      } finally {
        setIsSyncing(false);
      }
    }
  };

  const handleConfirmDeleteRole = async () => {
    if (!roleToDelete) return;
    const target = roleToDelete;
    setRoleToDelete(null);

    if (target.isSystem || target.id === 'admin') {
      onShowToast('error', 'ไม่สามารถลบได้', 'บทบาทตั้งต้นของระบบไม่สามารถลบได้ แต่แก้ไขสิทธิ์ได้');
      return;
    }

    const assignedCount = roleUsageCountMap.get(target.id) || 0;
    if (assignedCount > 0) {
      onShowToast(
        'error',
        'ยังมีผู้ใช้งานอยู่ในบทบาทนี้',
        `กรุณาย้ายผู้ใช้งานทั้ง ${assignedCount} คนไปบทบาทอื่นก่อนลบบทบาท "${target.name}"`
      );
      return;
    }

    const nextRoles = normalizedRoles.filter((r) => r.id !== target.id);
    onUpdateRoleList(nextRoles);
    onShowToast('success', 'ลบบทบาทสำเร็จ', `ลบบทบาท "${target.name}" ออกจากระบบแล้ว`);
    logAuditEvent({
      module: 'system',
      action: 'DELETE',
      entityType: 'role',
      entityId: target.id,
      entityLabel: target.name,
      summary: `ลบบทบาท "${target.name}" ออกจากระบบ`,
      source: 'UserManagementView',
    });

    if (sheetsConfig?.spreadsheetId) {
      setIsSyncing(true);
      try {
        await deleteRoleFromSheet(sheetsConfig.spreadsheetId, target.id);
      } catch (err: any) {
        console.warn('Delete role from sheet failed:', err);
      } finally {
        setIsSyncing(false);
      }
    }
  };

  // ============================================================
  // Sync Both Users & Roles From Google Sheets
  // ============================================================

  const handleRefreshFromSheet = async () => {
    if (!sheetsConfig?.spreadsheetId) {
      onShowToast('info', 'ยังไม่ได้เชื่อมต่อ Sheets', 'กรุณาเชื่อมต่อ Google Sheets ในหน้าตั้งค่า');
      return;
    }

    setIsSyncing(true);
    try {
      const [fetchedUsers, fetchedRoles] = await Promise.all([
        fetchUsersFromSheets(sheetsConfig.spreadsheetId),
        fetchRolesFromSheets(sheetsConfig.spreadsheetId),
      ]);

      onUpdateRoleList(mergeRolesWithDefaults(fetchedRoles));
      if (fetchedUsers && fetchedUsers.length > 0) {
        onUpdateStaffList(fetchedUsers);
      }

      onShowToast(
        'success',
        'ซิงค์ข้อมูลสิทธิ์สำเร็จ',
        `อัปเดตผู้ใช้ ${fetchedUsers.length} บัญชี · บทบาท ${
          mergeRolesWithDefaults(fetchedRoles).length
        } แม่แบบ`
      );
    } catch (e: any) {
      onShowToast('error', 'เกิดข้อผิดพลาด', e?.message || 'ไม่สามารถดึงข้อมูลจาก Sheets ได้');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncAllRolesToSheet = async () => {
    if (!sheetsConfig?.spreadsheetId) {
      onShowToast('info', 'ยังไม่ได้เชื่อมต่อ Sheets', 'กรุณาเชื่อมต่อ Google Sheets ในหน้าตั้งค่า');
      return;
    }

    setIsSyncing(true);
    try {
      const result = await syncAllRolesToSheet(sheetsConfig.spreadsheetId, normalizedRoles);
      const merged = mergeRolesWithDefaults(result.syncedRoles);
      onUpdateRoleList(merged);
      onShowToast(
        'success',
        'อัปเดตบทบาทและสิทธิ์ลง Sheets สำเร็จ',
        `เพิ่มใหม่ ${result.created} บทบาท · อัปเดต ${result.updated} บทบาท ลงแท็บ "${ROLES_TAB_NAME}"`
      );
    } catch (e: any) {
      onShowToast(
        'error',
        'อัปเดตบทบาทลง Sheets ไม่สำเร็จ',
        e?.message || 'กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleApplyDefaultRoleTemplate = () => {
    if (!editingRole || editingRole.id === 'admin') return;
    const def = getDefaultRoleTemplate(editingRole.id);
    if (!def) return;
    setRoleDescription(def.description);
    setRoleBaseTeam(def.baseTeam);
    setRoleColor(def.color);
    setRolePermissions([...def.permissions]);
    setRoleScopes({ ...def.scopes });
    onShowToast(
      'info',
      'โหลดสิทธิ์มาตรฐานล่าสุดแล้ว',
      `อัปเดตสิทธิ์เริ่มต้นของ "${def.name}" เรียบร้อย กด "บันทึกการแก้ไขบทบาท" เพื่อยืนยัน`
    );
  };

  return (
    <div className="w-full space-y-5 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div
        id="user-mgmt-card"
        className="w-full bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden flex flex-col"
      >
        {/* Top Header */}
        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl page-header-icon flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-tight truncate">
                จัดการผู้ใช้งานและระดับสิทธิ์
              </h1>
              <p className="text-xs text-slate-500 mt-1 tabular-nums truncate">
                {staffList.length} ผู้ใช้งาน · {normalizedRoles.length} บทบาท · รองรับปรับสิทธิ์รายบุคคล
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {sheetsConfig?.spreadsheetId && (
              <button
                id="btn-sync-users-from-sheet"
                type="button"
                onClick={handleRefreshFromSheet}
                disabled={isSyncing}
                title="ดึงข้อมูลผู้ใช้และบทบาทล่าสุดจาก Google Sheets"
                className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">ซิงค์จาก Sheets</span>
              </button>
            )}

            {subTab === 'users' ? (
              <button
                id="btn-open-add-user"
                type="button"
                onClick={handleStartAddUser}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>เพิ่มผู้ใช้ใหม่</span>
              </button>
            ) : (
              <button
                id="btn-open-add-role"
                type="button"
                onClick={handleStartAddRole}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>สร้างบทบาทใหม่</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-tab Segmented Bar */}
        <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="หมวดจัดการสิทธิ์"
            className="inline-flex items-center bg-slate-200/60 p-1 rounded-xl gap-1 self-start"
          >
            <button
              id="tab-rbac-users"
              type="button"
              role="tab"
              aria-selected={subTab === 'users'}
              onClick={() => setSubTab('users')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap tabular-nums inline-flex items-center gap-2 ${
                subTab === 'users'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className={`w-3.5 h-3.5 ${subTab === 'users' ? 'text-blue-600' : 'text-slate-400'}`} />
              <span>
                {isTeamScopedManager
                  ? `สมาชิกทีม${managerDivisionLabel ? ` ${managerDivisionLabel}` : ''} (${visibleStaffPool.length})`
                  : `ผู้ใช้งาน (${visibleStaffPool.length})`}
              </span>
            </button>
            {!isTeamScopedManager && (
              <button
                id="tab-rbac-roles"
                type="button"
                role="tab"
                aria-selected={subTab === 'roles'}
                onClick={() => setSubTab('roles')}
                className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap tabular-nums inline-flex items-center gap-2 ${
                  subTab === 'roles'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className={`w-3.5 h-3.5 ${subTab === 'roles' ? 'text-blue-600' : 'text-slate-400'}`} />
                <span>บทบาทและแม่แบบสิทธิ์ ({normalizedRoles.length})</span>
              </button>
            )}
          </div>

          {subTab === 'users' && (
            <div className="flex flex-wrap items-center gap-2 flex-1 sm:max-w-xl justify-end">
              <div className="relative flex-1 min-w-[160px]">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="ค้นหาชื่อ, อีเมล, ตำแหน่ง, คลัง..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
              <select
                value={userWarehouseFilter}
                onChange={(e) => setUserWarehouseFilter(e.target.value)}
                aria-label="กรองตามคลังสินค้า"
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="all">ทุกคลังสินค้า</option>
                {warehouses.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.shortName} ({wh.code})
                  </option>
                ))}
              </select>
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                aria-label="กรองตามบทบาท"
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-xl text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="all">ทุกบทบาท</option>
                {assignableRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatRoleShortName(r.name)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* ============================================================
            SUB-TAB 1: USERS MANAGEMENT LIST
            ============================================================ */}
        {subTab === 'users' && (
          <div className="p-4 sm:p-6 space-y-4">

            {/* User List Table/Rows (Zero-Pill Clean Metadata) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                <span className="font-semibold text-slate-700">
                  แสดง {filteredStaffList.length} จาก {visibleStaffPool.length} บัญชี
                  {isTeamScopedManager && managerDivisionLabel
                    ? ` (เฉพาะทีม ${managerDivisionLabel})`
                    : ''}
                </span>
                <span className="text-[11px]">แท็บ Google Sheets: {USERS_TAB_NAME}</span>
              </div>

              {filteredStaffList.length === 0 ? (
                <div className="py-10 text-center border border-slate-200/80 rounded-2xl bg-slate-50/50 space-y-2">
                  <p className="text-sm font-semibold text-slate-700">ไม่พบผู้ใช้งานที่ตรงกับคำค้นหา</p>
                  <p className="text-xs text-slate-500">ลองเปลี่ยนคำค้นหาหรือเลือกดูทุกบทบาท</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                  {filteredStaffList.map((user) => {
                    const isCurrent = user.id === currentUser.id;
                    const access = computeEffectiveAccess(user, normalizedRoles);
                    const colorStyle = getRoleColorStyle(access.roleDef.color);
                    const isInactive = user.status === 'inactive';

                    return (
                      <div
                        key={user.id}
                        id={`user-item-${user.id}`}
                        className={`px-4 py-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isCurrent ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                        } ${isInactive ? 'opacity-65' : ''}`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <UserAvatar
                            name={user.name}
                            avatar={user.avatar}
                            size="md"
                            className="border border-slate-200 shrink-0"
                            fallbackClassName="bg-blue-600 text-white"
                          />

                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {user.name}
                              </span>
                              {(() => {
                                const userWh = getWarehouseById(warehouses, user.warehouseId);
                                const whTone = getWarehouseColorOption(userWh.colorTone);
                                const whAccess = getUserWarehouseAccess(
                                  user,
                                  normalizedRoles,
                                  warehouses.map((w) => w.id)
                                );
                                const extraWhList =
                                  whAccess.mode === 'multi' && whAccess.allowedIds
                                    ? whAccess.allowedIds
                                        .filter((id) => id !== userWh.id)
                                        .map((id) => getWarehouseById(warehouses, id))
                                    : [];
                                return (
                                  <>
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${whTone.badgeClass}`}
                                      title={`คลังประจำตัว: ${userWh.name} (${userWh.code})`}
                                    >
                                      <Warehouse className="w-2.5 h-2.5 shrink-0" />
                                      {userWh.shortName}
                                    </span>
                                    {whAccess.mode === 'all' && (
                                      <span
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#12376A]/20 bg-[#12376A]/8 text-[#12376A] text-[10px] font-bold"
                                        title="มองเห็นและสลับใช้งานได้ทุกคลังสินค้าทั้งบริษัท"
                                      >
                                        <Globe2 className="w-2.5 h-2.5 shrink-0" />
                                        ทุกคลัง
                                      </span>
                                    )}
                                    {whAccess.mode === 'multi' && extraWhList.length > 0 && (
                                      <span
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#C98A2E]/35 bg-[#C98A2E]/10 text-[#9A6518] text-[10px] font-bold tabular-nums"
                                        title={`ดูแลหลายคลัง (${extraWhList.length + 1} คลัง): ${[
                                          userWh.shortName,
                                          ...extraWhList.map((w) => w.shortName),
                                        ].join(', ')}`}
                                      >
                                        <Building2 className="w-2.5 h-2.5 shrink-0" />
                                        +{extraWhList.length} คลัง
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                              {isCurrent && (
                                <span className="text-[11px] font-bold text-blue-600">
                                  (คุณกำลังใช้งาน)
                                </span>
                              )}
                              {isInactive && (
                                <span className="text-[11px] font-semibold text-rose-600">
                                  · ระงับการใช้งาน
                                </span>
                              )}
                            </div>

                            {/* Clean Zero-Pill Metadata Line */}
                            <div className="text-xs text-slate-600 flex items-center flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                              <span className={`font-bold ${colorStyle.textClass}`}>
                                {formatRoleShortName(access.roleDef.name)}
                              </span>
                              {access.secondaryRoleDefs.length > 0 && (
                                <span className="font-semibold text-indigo-700">
                                  +{' '}
                                  {access.secondaryRoleDefs
                                    .map((sec) => formatRoleShortName(sec.name))
                                    .join(' + ')}
                                </span>
                              )}
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span>ทีม{getTeamGroupLabel(access.teamGroup)}</span>
                              {user.position?.trim() && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span>{user.position.trim()}</span>
                                </>
                              )}
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="text-slate-500">
                                {access.permissions.size}/{ALL_PERMISSION_KEYS.length} สิทธิ์
                              </span>
                              {access.overrideSummary.totalOverrides > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="font-semibold text-amber-700">
                                    ปรับเฉพาะบุคคล {access.overrideSummary.totalOverrides} จุด
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="flex items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 flex-wrap tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Mail className="w-3 h-3 text-slate-400" />
                                {user.email}
                              </span>
                              {user.phone && (
                                <span className="inline-flex items-center gap-1">
                                  <Phone className="w-3 h-3 text-slate-400" />
                                  {user.phone}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <Lock className="w-3 h-3 text-slate-400" />
                                {user.password || user.hasPassword ? 'ตั้งรหัสผ่านแล้ว' : 'ยังไม่ตั้งรหัส'}
                              </span>
                              {user.lastLogin && (
                                <span className="inline-flex items-center gap-1 text-slate-400">
                                  <Calendar className="w-3 h-3" />
                                  เข้าล่าสุด {new Date(user.lastLogin).toLocaleDateString('th-TH')}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                          <button
                            id={`btn-edit-user-${user.id}`}
                            type="button"
                            onClick={() => handleStartEditUser(user)}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/60 text-slate-700 hover:text-blue-700 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>แก้ไขและปรับสิทธิ์</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================
            SUB-TAB 2: DYNAMIC ROLE TEMPLATES LIST
            ============================================================ */}
        {subTab === 'roles' && (
          <div className="p-4 sm:p-6 space-y-4">

            {/* Role Catalog List */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-700">
                    บทบาททั้งหมด ({normalizedRoles.length} แม่แบบ)
                  </span>
                  <span className="text-[11px] text-slate-400">· แท็บ Google Sheets: {ROLES_TAB_NAME}</span>
                </div>

                {sheetsConfig?.spreadsheetId && (
                  <button
                    id="btn-sync-roles-to-sheet"
                    type="button"
                    disabled={isSyncing}
                    onClick={handleSyncAllRolesToSheet}
                    title="บันทึกบทบาทตั้งต้นทั้งหมด (รวมถึง สโตร์) และสิทธิ์ล่าสุดลงแท็บระดับสิทธิ์ใน Google Sheets"
                    className="px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-700 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>อัปเดตบทบาทลง Sheets</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                {normalizedRoles.map((role) => {
                  const colorStyle = getRoleColorStyle(role.color);
                  const assignedUsers = roleUsageCountMap.get(role.id) || 0;
                  const canDeleteRole = !role.isSystem && role.id !== 'admin';

                  return (
                    <div
                      key={role.id}
                      id={`role-item-${role.id}`}
                      className="px-4 py-3.5 hover:bg-slate-50/70 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-sm font-bold ${colorStyle.textClass}`}>
                            {role.name}
                          </span>
                          {role.isSystem && (
                            <span className="text-[11px] font-medium text-slate-400">
                              · บทบาทตั้งต้น
                            </span>
                          )}
                        </div>

                        {role.description && (
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {role.description}
                          </p>
                        )}

                        <div className="text-[11px] text-slate-500 flex items-center flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                          <span className="font-semibold text-slate-700">
                            {assignedUsers} ผู้ใช้งาน
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span>
                            {role.permissions.length}/{ALL_PERMISSION_KEYS.length} สิทธิ์
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span>
                            ข้อมูลขาย:{' '}
                            {role.scopes.sales === 'all'
                              ? 'ทั้งบริษัท'
                              : role.scopes.sales === 'team'
                                ? 'เฉพาะทีมของฉัน'
                                : 'เฉพาะของตนเอง'}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span>
                            ค่าใช้จ่าย:{' '}
                            {role.scopes.expenses === 'all'
                              ? 'ทั้งบริษัท'
                              : role.scopes.expenses === 'team'
                                ? 'เฉพาะทีมของฉัน'
                                : 'เฉพาะของตนเอง'}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span>ทีม{getTeamGroupLabel(role.baseTeam)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 self-end md:self-center shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDuplicateRole(role)}
                          title="คัดลอกเป็นบทบาทใหม่"
                          className="px-2.5 py-1.5 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-600 text-xs font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>คัดลอก</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleStartEditRole(role)}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/60 text-slate-700 hover:text-blue-700 text-xs font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>แก้ไขสิทธิ์</span>
                        </button>

                        {canDeleteRole && (
                          <button
                            type="button"
                            onClick={() => setRoleToDelete(role)}
                            title={
                              assignedUsers > 0
                                ? `ยังมีผู้ใช้ ${assignedUsers} คนในบทบาทนี้`
                                : 'ลบบทบาทนี้'
                            }
                            className="p-1.5 rounded-xl border border-slate-200 hover:border-rose-300 hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-start gap-2 text-[11px] text-slate-500 pt-1">
                <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  เมื่อแก้ไขสิทธิ์ในแม่แบบบทบาท ระบบจะอัปเดตสิทธิ์ให้พนักงานทุกคนในบทบาทนั้นทันที ยกเว้นรายการที่มีการกำหนดปรับสิทธิ์เฉพาะบุคคลไว้
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-50/80 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-1.5">
            <BrandLogo brand="google-sheets" className="w-4 h-4 text-[#34A853] shrink-0" />
            <span>
              {sheetsConfig?.spreadsheetId
                ? `ซิงค์รวมศูนย์บน Google Sheets · แท็บ "${USERS_TAB_NAME}" และ "${ROLES_TAB_NAME}"`
                : 'ยังไม่ได้เชื่อมต่อ Google Sheets (บันทึกไว้ในเครื่องชั่วคราว)'}
            </span>
          </div>
        </div>
      </div>

      {/* Add / Edit User & Per-User Permissions Popup Modal */}
      {isUserFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSyncing) {
              setIsUserFormOpen(false);
              setEditingUser(null);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
        >
          <form
            onSubmit={handleSaveUser}
            className="w-full max-w-4xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  {editingUser ? <Edit2 className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <h4 id="user-modal-title" className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    {editingUser ? `แก้ไขข้อมูลและปรับสิทธิ์: ${editingUser.name}` : 'เพิ่มผู้ใช้งานใหม่เข้าสู่ระบบ'}
                  </h4>
                  <p className="text-xs text-slate-500 truncate">
                    {editingUser
                      ? `${editingUser.email} · ปรับข้อมูลส่วนตัว บทบาทหลัก หรือกำหนดสิทธิ์เฉพาะบุคคล`
                      : 'ระบุข้อมูลบัญชีและกำหนดบทบาทเริ่มต้นสำหรับเข้าสู่ระบบ'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setIsUserFormOpen(false);
                  setEditingUser(null);
                }}
                className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-2 rounded-xl transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4 bg-slate-50/50">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    อีเมล (สำหรับ Login) *
                  </label>
                  <input
                    id="input-user-email"
                    type="email"
                    required
                    placeholder="เช่น somchai@iorawater.com"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อ-นามสกุล *
                  </label>
                  <input
                    id="input-user-name"
                    type="text"
                    required
                    placeholder="เช่น สมชาย ใจดี"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    บทบาทหลัก (Role Template) *
                  </label>
                  <select
                    id="select-user-role"
                    value={formRole}
                    onChange={(e) => handleFormRoleChange(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white font-semibold"
                  >
                    {assignableRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    กลุ่มทีมงาน (สำหรับตัวกรองเซลล์/คนขับ)
                  </label>
                  <select
                    id="select-user-team"
                    value={formTeamGroup}
                    onChange={(e) => setFormTeamGroup(e.target.value as TeamGroup)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  >
                    {TEAM_GROUP_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                    <Warehouse className="w-3.5 h-3.5 text-[#1D5297]" />
                    คลังสินค้าประจำตัว (Assigned Warehouse)
                  </label>
                  <select
                    id="select-user-warehouse"
                    value={formWarehouseId}
                    onChange={(e) => {
                      const nextPrimary = normalizeWarehouseId(e.target.value);
                      setFormWarehouseId(nextPrimary);
                      if (formWarehouseAccessMode === 'multi') {
                        setFormOverrides((prev) => {
                          if (!prev) return prev;
                          const prevIds = sanitizeAllowedWarehouseIds(prev.allowedWarehouseIds);
                          const merged = Array.from(new Set([nextPrimary, ...prevIds]));
                          return normalizeUserOverridesAgainstRole(
                            { ...prev, allowedWarehouseIds: merged },
                            combinedFormBaseRoleDef
                          );
                        });
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white font-semibold"
                  >
                    {warehouses.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.name} ({wh.code}){wh.isMain ? ' · คลังหลัก' : ''}
                        {wh.status === 'inactive' ? ' [ปิดใช้งาน]' : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    คลังหลักเริ่มต้นเมื่อเข้าสู่ระบบ (หัวหน้างานขึ้นไปสามารถเปิดสิทธิ์ดูและใช้งานหลายคลังด้านล่างได้)
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ตำแหน่งงาน
                  </label>
                  <input
                    id="input-user-position"
                    type="text"
                    placeholder="เช่น พนักงานขายอาวุโส, แอดมินออนไลน์"
                    value={formPosition}
                    onChange={(e) => setFormPosition(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    เบอร์โทรศัพท์ติดต่อ
                  </label>
                  <input
                    id="input-user-phone"
                    type="tel"
                    placeholder="เช่น 081-234-5678"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    รหัสผ่านเข้าใช้งาน (เว้นว่างได้)
                  </label>
                  <input
                    id="input-user-password"
                    type="text"
                    placeholder="เช่น 1234 หรือรหัสเฉพาะบุคคล"
                    value={formPassword}
                    onChange={(e) => setFormPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    สถานะบัญชี
                  </label>
                  <select
                    id="select-user-status"
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  >
                    <option value="active">ใช้งานปกติ (Active)</option>
                    <option value="inactive">ระงับการใช้งาน (Inactive)</option>
                  </select>
                </div>
              </div>

              {/* Multi-Warehouse Visibility & Operation Access (Supervisor-level & above) */}
              <div className="rounded-xl border border-slate-200/90 bg-white p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#12376A]/10 text-[#12376A] flex items-center justify-center shrink-0 mt-0.5">
                      <Building2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>สิทธิ์การมองเห็นและใช้งานหลายคลังสินค้า</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#12376A]/8 text-[#12376A]">
                          ระดับหัวหน้างานขึ้นไป
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        กำหนดให้พนักงานระดับหัวหน้างานขึ้นไปสามารถสลับดูข้อมูลและปฏิบัติงานข้ามคลังที่ดูแลได้จากแถบเลือกคลังด้านบน
                      </p>
                    </div>
                  </div>
                </div>

                {selectedFormRoleDef.id === 'admin' ? (
                  <div className="flex items-center gap-2 text-[11px] text-[#12376A] bg-[#12376A]/5 border border-[#12376A]/15 rounded-lg px-3 py-2 font-medium">
                    <Globe2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      ผู้ดูแลระบบสูงสุด (Admin) มีสิทธิ์มองเห็นและสลับใช้งานได้ทุกคลังสินค้าทั้งบริษัทโดยอัตโนมัติ
                    </span>
                  </div>
                ) : !isFormTargetSupervisorOrAbove ? (
                  <div className="flex items-start gap-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      บทบาทปัจจุบันต่ำกว่าระดับหัวหน้างาน — บัญชีนี้จะเห็นและทำงานได้เฉพาะในคลังประจำตัว ({getWarehouseById(warehouses, formWarehouseId).shortName}) เท่านั้น หากต้องการเปิดสิทธิ์หลายคลัง กรุณาปรับบทบาทเป็นระดับหัวหน้างานขึ้นไปก่อน
                    </span>
                  </div>
                ) : isTeamScopedManager ? (
                  <div className="flex items-start gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      สิทธิ์คลังปัจจุบัน:{' '}
                      <strong className="text-slate-900">
                        {formWarehouseAccessMode === 'all'
                          ? 'ทุกคลังทั้งบริษัท'
                          : formWarehouseAccessMode === 'multi'
                            ? `${formSelectedAllowedWarehouses.length} คลัง (${formSelectedAllowedWarehouses
                                .map((id) => getWarehouseById(warehouses, id).shortName)
                                .join(', ')})`
                            : `เฉพาะคลังประจำตัว (${getWarehouseById(warehouses, formWarehouseId).shortName})`}
                      </strong>{' '}
                      · กรุณาติดต่อ Admin หรือผู้จัดการฝ่ายหากต้องการปรับสิทธิ์การเข้าถึงข้ามคลัง
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* 3 Access Modes */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        id="btn-wh-access-single"
                        onClick={() => handleChangeWarehouseAccessMode('single')}
                        className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                          formWarehouseAccessMode === 'single'
                            ? 'border-[#1D5297] bg-[#1D5297]/8 ring-1 ring-[#1D5297]/30'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold ${
                              formWarehouseAccessMode === 'single' ? 'text-[#12376A]' : 'text-slate-800'
                            }`}
                          >
                            เฉพาะคลังประจำตัว
                          </span>
                          <span
                            className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              formWarehouseAccessMode === 'single'
                                ? 'border-[#1D5297]'
                                : 'border-slate-300'
                            }`}
                          >
                            {formWarehouseAccessMode === 'single' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#1D5297]" />
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          เห็นเฉพาะข้อมูลของ {getWarehouseById(warehouses, formWarehouseId).shortName}
                        </p>
                      </button>

                      <button
                        type="button"
                        id="btn-wh-access-multi"
                        onClick={() => handleChangeWarehouseAccessMode('multi')}
                        className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                          formWarehouseAccessMode === 'multi'
                            ? 'border-[#C98A2E] bg-[#C98A2E]/8 ring-1 ring-[#C98A2E]/30'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold ${
                              formWarehouseAccessMode === 'multi' ? 'text-[#9A6518]' : 'text-slate-800'
                            }`}
                          >
                            เลือกหลายคลังที่ดูแล
                          </span>
                          <span
                            className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              formWarehouseAccessMode === 'multi'
                                ? 'border-[#C98A2E]'
                                : 'border-slate-300'
                            }`}
                          >
                            {formWarehouseAccessMode === 'multi' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#C98A2E]" />
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          ระบุคลังสาขาที่อนุญาตให้ดูและสลับใช้งานได้
                        </p>
                      </button>

                      <button
                        type="button"
                        id="btn-wh-access-all"
                        onClick={() => handleChangeWarehouseAccessMode('all')}
                        className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                          formWarehouseAccessMode === 'all'
                            ? 'border-[#12376A] bg-[#12376A]/8 ring-1 ring-[#12376A]/30'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold ${
                              formWarehouseAccessMode === 'all' ? 'text-[#12376A]' : 'text-slate-800'
                            }`}
                          >
                            ทุกคลังทั้งบริษัท
                          </span>
                          <span
                            className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              formWarehouseAccessMode === 'all'
                                ? 'border-[#12376A]'
                                : 'border-slate-300'
                            }`}
                          >
                            {formWarehouseAccessMode === 'all' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#12376A]" />
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          ดูภาพรวมและสลับได้ทุกคลัง (รวมคลังใหม่ในอนาคต)
                        </p>
                      </button>
                    </div>

                    {/* Multi-warehouse Checkbox Grid */}
                    {formWarehouseAccessMode === 'multi' && (
                      <div className="rounded-xl border border-[#C98A2E]/30 bg-amber-50/35 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[11px] font-bold text-slate-800 tabular-nums">
                            เลือกคลังสินค้าที่อนุญาตให้มองเห็นและใช้งาน ({formSelectedAllowedWarehouses.length}/{warehouses.filter((w) => w.status === 'active' || formSelectedAllowedWarehouses.includes(w.id)).length} คลัง)
                          </div>
                          {warehouses.filter((w) => w.status === 'active').length > 1 && (
                            <button
                              type="button"
                              onClick={handleSelectAllActiveWarehouses}
                              className="text-[11px] font-semibold text-[#1D5297] hover:underline cursor-pointer"
                            >
                              เลือกทุกคลังที่เปิดใช้งาน
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {warehouses
                            .filter(
                              (wh) =>
                                wh.status === 'active' ||
                                wh.id === normalizeWarehouseId(formWarehouseId) ||
                                formSelectedAllowedWarehouses.includes(wh.id)
                            )
                            .map((wh) => {
                              const isPrimary = wh.id === normalizeWarehouseId(formWarehouseId);
                              const checked = isPrimary || formSelectedAllowedWarehouses.includes(wh.id);
                              const tone = getWarehouseColorOption(wh.colorTone);
                              return (
                                <label
                                  key={wh.id}
                                  className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs transition-colors select-none ${
                                    isPrimary
                                      ? 'border-[#12376A]/35 bg-[#12376A]/6 text-[#12376A] font-semibold cursor-default'
                                      : checked
                                        ? 'border-[#C98A2E] bg-white text-slate-900 font-semibold cursor-pointer shadow-2xs'
                                        : 'border-slate-200 bg-white/80 hover:bg-white text-slate-700 cursor-pointer'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={isPrimary}
                                    onChange={() => handleToggleAllowedWarehouse(wh.id)}
                                    className="w-3.5 h-3.5 rounded border-slate-300 text-[#1D5297] focus:ring-[#1D5297]/30 shrink-0 cursor-pointer disabled:opacity-70"
                                  />
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${tone.dotClass}`} />
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate leading-tight">
                                      {wh.shortName}
                                      {isPrimary && (
                                        <span className="ml-1 text-[10px] font-bold text-[#1D5297]">
                                          (คลังประจำตัว)
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-500 font-mono truncate">
                                      {wh.code} · {wh.name}
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                        </div>

                        {formSelectedAllowedWarehouses.length <= 1 && (
                          <p className="text-[11px] text-amber-800">
                            {warehouses.filter((w) => w.status === 'active').length <= 1
                              ? 'ปัจจุบันมี 1 คลังที่เปิดใช้งานในระบบ หากมีการเพิ่มคลังสาขาใหม่ในเมนู "จัดการคลังสินค้า" สามารถกลับมาติ๊กเลือกเพิ่มที่นี่ได้ หรือเลือกโหมด "ทุกคลังทั้งบริษัท"'
                              : 'กรุณาติ๊กเลือกคลังสินค้าเพิ่มเติมอย่างน้อย 1 คลัง (หากเลือกเฉพาะคลังประจำตัว ระบบจะบันทึกเป็นโหมดเฉพาะคลังประจำตัว)'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Secondary Roles / Dual-Position Selector */}
              <div className="rounded-xl border border-slate-200/90 bg-white p-3.5 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      บทบาทรอง / ตำแหน่งควบ (เลือกได้หลายตำแหน่ง)
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      ใช้กรณีพนักงานรับผิดชอบมากกว่า 1 ทีม เช่น หัวหน้างาน (Motocycle) ควบ พนักงานขาย (Pre-Order) เพื่อให้หัวหน้าทีม Pre-Order ตั้งค่า Route Plan และเห็นลูกค้า/เช็คอิน/ค่าใช้จ่ายของพนักงานคนนี้ได้
                    </p>
                  </div>
                  {selectedFormSecondaryRoleDefs.length > 0 && !isTeamScopedManager && selectedFormRoleDef.id !== 'admin' && (
                    <button
                      type="button"
                      onClick={() => setFormSecondaryRoles([])}
                      className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 transition-colors cursor-pointer shrink-0"
                    >
                      ล้างบทบาทรอง
                    </button>
                  )}
                </div>

                {selectedFormRoleDef.id === 'admin' ? (
                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                    ผู้ดูแลระบบสูงสุด (Admin) มีสิทธิ์เข้าถึงทุกทีมและทุกเมนูอยู่แล้ว ไม่จำเป็นต้องเพิ่มบทบาทรอง
                  </p>
                ) : isTeamScopedManager ? (
                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
                    {selectedFormSecondaryRoleDefs.length > 0
                      ? `บทบาทรองปัจจุบัน: ${selectedFormSecondaryRoleDefs.map((r) => formatRoleShortName(r.name)).join(', ')} (ติดต่อ Admin หรือผู้จัดการฝ่ายหากต้องการแก้ไขตำแหน่งควบข้ามทีม)`
                      : 'การกำหนดบทบาทรองข้ามทีมสงวนสิทธิ์เฉพาะ Admin หรือผู้จัดการฝ่ายเท่านั้น'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {normalizedRoles
                      .filter(
                        (r) =>
                          r.id !== selectedFormRoleDef.id &&
                          (r.id !== 'admin' || currentUser.role === 'admin')
                      )
                      .map((r) => {
                        const checked = formSecondaryRoles.some(
                          (id) => id.toLowerCase() === r.id.toLowerCase()
                        );
                        return (
                          <label
                            key={r.id}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs transition-colors cursor-pointer select-none ${
                              checked
                                ? 'border-blue-500 bg-blue-50/70 text-blue-900 font-semibold'
                                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleSecondaryRole(r.id)}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500/30 shrink-0 cursor-pointer"
                            />
                            <span className="truncate">{formatRoleShortName(r.name)}</span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Role Template Summary */}
              <div className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/80 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">{selectedFormRoleDef.name}</span>
                  {selectedFormSecondaryRoleDefs.length > 0 && (
                    <span className="font-semibold text-indigo-700">
                      {' '}
                      + {selectedFormSecondaryRoleDefs.map((r) => formatRoleShortName(r.name)).join(' + ')}
                    </span>
                  )}
                  {selectedFormRoleDef.description && (
                    <span className="text-slate-500"> · {selectedFormRoleDef.description}</span>
                  )}
                </div>
              </div>

              {/* Collapsible Per-User Sparse Override Matrix */}
              <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowUserOverrides((prev) => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-2">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>ปรับสิทธิ์เฉพาะบุคคล (Override จากบทบาทหลัก)</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      ไม่ต้องตั้งค่าก็ได้ — หากไม่ปรับ ระบบจะสืบทอดสิทธิ์ตามบทบาทหลักและบทบาทรองอัตโนมัติ
                    </p>
                  </div>
                  {showUserOverrides ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {showUserOverrides && (
                  <div className="p-4 border-t border-slate-200/80 bg-slate-50/40">
                    <PermissionMatrixEditor
                      mode="user_override"
                      baseRole={combinedFormBaseRoleDef}
                      overrides={formOverrides}
                      disabled={selectedFormRoleDef.id === 'admin' || isTeamScopedManager}
                      disabledNotice={
                        selectedFormRoleDef.id === 'admin'
                          ? 'บทบาทผู้ดูแลระบบสูงสุด (Admin) ถูกล็อกให้มีสิทธิ์ครบทุกฟังก์ชันเสมอ เพื่อป้องกันการล็อกระบบ'
                          : 'หัวหน้างานประจำทีมไม่สามารถแก้ไขสิทธิ์พิเศษเฉพาะบุคคลหรือขยายขอบเขตข้อมูลข้ามทีมได้ กรุณาติดต่อ Admin หรือผู้จัดการฝ่าย'
                      }
                      onChangeOverrides={setFormOverrides}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Modal Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200/80 bg-white flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsUserFormOpen(false);
                  setEditingUser(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                ยกเลิก
              </button>
              <button
                id="btn-save-user-submit"
                type="submit"
                disabled={isSyncing}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{editingUser ? 'บันทึกการแก้ไข' : 'บันทึกและซิงค์ลง Sheets'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Role Template Popup Modal */}
      {isRoleFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSyncing) {
              setIsRoleFormOpen(false);
              setEditingRole(null);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-150"
        >
          <form
            onSubmit={handleSaveRole}
            className="w-full max-w-4xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-150"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 id="role-modal-title" className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    {editingRole ? `แก้ไขแม่แบบบทบาท: ${editingRole.name}` : 'สร้างบทบาทใหม่'}
                  </h4>
                  {editingRole && (roleUsageCountMap.get(editingRole.id) || 0) > 0 ? (
                    <p className="text-xs text-blue-700 mt-0.5 tabular-nums truncate">
                      การบันทึกจะมีผลกับผู้ใช้ {roleUsageCountMap.get(editingRole.id)} คนในบทบาทนี้ทันที (ยกเว้นจุดที่ปรับเฉพาะบุคคลไว้)
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      กำหนดชื่อบทบาท ขอบเขตข้อมูล และสิทธิ์การเข้าถึงในแต่ละโมดูล
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label="ปิดหน้าต่าง"
                onClick={() => {
                  setIsRoleFormOpen(false);
                  setEditingRole(null);
                }}
                className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-2 rounded-xl transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4 bg-slate-50/50">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ชื่อบทบาท (Role Name) *
                  </label>
                  <input
                    id="input-role-name"
                    type="text"
                    required
                    placeholder="เช่น หัวหน้าทีมโลจิสติกส์, แอดมินออนไลน์กะบ่าย"
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    กลุ่มทีมงานเริ่มต้น
                  </label>
                  <select
                    id="select-role-team"
                    value={roleBaseTeam}
                    onChange={(e) => setRoleBaseTeam(e.target.value as TeamGroup)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  >
                    {TEAM_GROUP_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    โทนสีประจำบทบาท
                  </label>
                  <select
                    id="select-role-color"
                    value={roleColor}
                    onChange={(e) => setRoleColor(e.target.value as RoleColorTone)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  >
                    {ROLE_COLOR_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    คำอธิบายขอบเขตหน้าที่
                  </label>
                  <input
                    id="input-role-description"
                    type="text"
                    placeholder="อธิบายสั้นๆ ว่าตำแหน่งนี้เข้าถึงและทำอะไรได้บ้าง"
                    value={roleDescription}
                    onChange={(e) => setRoleDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-900 bg-white"
                  />
                </div>
              </div>

              {/* Permission Matrix Editor for Role */}
              <div className="p-4 rounded-xl bg-white border border-slate-200/90 space-y-3">
                {editingRole && editingRole.id !== 'admin' && getDefaultRoleTemplate(editingRole.id) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <span className="text-[11px] text-slate-500">
                      ต้องการอัปเดตสิทธิ์ของบทบาทนี้ให้ตรงกับเมนูและฟังก์ชันล่าสุดของระบบ?
                    </span>
                    <button
                      type="button"
                      onClick={handleApplyDefaultRoleTemplate}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>ใช้สิทธิ์มาตรฐานล่าสุด</span>
                    </button>
                  </div>
                )}

                <PermissionMatrixEditor
                  mode="role"
                  permissions={rolePermissions}
                  scopes={roleScopes}
                  disabled={editingRole?.id === 'admin'}
                  disabledNotice="บทบาท Admin หลักของระบบถูกล็อกสิทธิ์เต็มทุกฟังก์ชันเพื่อความปลอดภัย สามารถแก้ไขได้เฉพาะชื่อและคำอธิบาย"
                  onChangePermissions={setRolePermissions}
                  onChangeScopes={setRoleScopes}
                />
              </div>
            </div>

            {/* Modal Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200/80 bg-white flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsRoleFormOpen(false);
                  setEditingRole(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                ยกเลิก
              </button>
              <button
                id="btn-save-role-submit"
                type="submit"
                disabled={isSyncing}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{editingRole ? 'บันทึกการแก้ไขบทบาท' : 'สร้างบทบาทและซิงค์ลง Sheets'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Role Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(roleToDelete)}
        title="ยืนยันการลบบทบาท"
        message={
          roleToDelete
            ? `ต้องการลบบทบาท "${roleToDelete.name}" ออกจากระบบและแท็บ "${ROLES_TAB_NAME}" ใช่หรือไม่?`
            : ''
        }
        confirmText="ลบบทบาท"
        cancelText="ยกเลิก"
        type="danger"
        onConfirm={handleConfirmDeleteRole}
        onCancel={() => setRoleToDelete(null)}
      />
    </div>
  );
};
