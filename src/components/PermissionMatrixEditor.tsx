import React, { useMemo } from 'react';
import {
  DataScope,
  DataScopeKey,
  PermissionKey,
  RoleDefinition,
  UserPermissionOverrides,
} from '../types';
import {
  ALL_PERMISSION_KEYS,
  DATA_SCOPE_DEFS,
  PERMISSION_MODULES,
  PermissionRowDef,
  computeEffectiveAccess,
  formatRoleShortName,
  normalizeUserOverridesAgainstRole,
} from '../services/permissions';
import { Check, Lock, RotateCcw } from 'lucide-react';

interface RoleModeProps {
  mode: 'role';
  permissions: PermissionKey[];
  scopes: Record<DataScopeKey, DataScope>;
  disabled?: boolean;
  disabledNotice?: string;
  onChangePermissions: (next: PermissionKey[]) => void;
  onChangeScopes: (next: Record<DataScopeKey, DataScope>) => void;
}

interface UserOverrideModeProps {
  mode: 'user_override';
  baseRole: RoleDefinition;
  overrides?: UserPermissionOverrides;
  disabled?: boolean;
  disabledNotice?: string;
  onChangeOverrides: (next: UserPermissionOverrides | undefined) => void;
}

type PermissionMatrixEditorProps = RoleModeProps | UserOverrideModeProps;

export const PermissionMatrixEditor: React.FC<PermissionMatrixEditorProps> = (props) => {
  const isRoleMode = props.mode === 'role';
  const disabled = Boolean(props.disabled);

  const effectiveState = useMemo(() => {
    if (props.mode === 'role') {
      return {
        effectivePerms: new Set<PermissionKey>(props.permissions),
        rolePerms: new Set<PermissionKey>(props.permissions),
        effectiveScopes: props.scopes,
        roleScopes: props.scopes,
        grantSet: new Set<PermissionKey>(),
        revokeSet: new Set<PermissionKey>(),
        grantCount: 0,
        revokeCount: 0,
        scopeOverrideCount: 0,
        warehouseOverrideCount: 0,
      };
    }

    const normalized = normalizeUserOverridesAgainstRole(props.overrides, props.baseRole);
    const access = computeEffectiveAccess(
      {
        id: '__preview__',
        name: '',
        email: '',
        role: props.baseRole.id,
        permissionOverrides: normalized,
      },
      [props.baseRole]
    );

    return {
      effectivePerms: access.permissions,
      rolePerms: new Set<PermissionKey>(props.baseRole.permissions),
      effectiveScopes: access.scopes,
      roleScopes: props.baseRole.scopes,
      grantSet: new Set<PermissionKey>(normalized?.grant || []),
      revokeSet: new Set<PermissionKey>(normalized?.revoke || []),
      grantCount: access.overrideSummary.grantCount,
      revokeCount: access.overrideSummary.revokeCount,
      scopeOverrideCount: access.overrideSummary.scopeOverrideCount,
      warehouseOverrideCount: access.overrideSummary.warehouseOverrideCount,
    };
  }, [props]);

  const applyEffectiveSet = (nextEffective: Set<PermissionKey>) => {
    if (disabled) return;
    if (props.mode === 'role') {
      props.onChangePermissions(ALL_PERMISSION_KEYS.filter((k) => nextEffective.has(k)));
      return;
    }

    const rolePermSet = effectiveState.rolePerms;
    const grant: PermissionKey[] = [];
    const revoke: PermissionKey[] = [];

    for (const key of ALL_PERMISSION_KEYS) {
      const inRole = rolePermSet.has(key);
      const inNext = nextEffective.has(key);
      if (inNext && !inRole) grant.push(key);
      if (!inNext && inRole) revoke.push(key);
    }

    const nextOverrides = normalizeUserOverridesAgainstRole(
      {
        grant,
        revoke,
        scopes: props.overrides?.scopes,
        allowedWarehouseIds: props.overrides?.allowedWarehouseIds,
      },
      props.baseRole
    );
    props.onChangeOverrides(nextOverrides);
  };

  const handleTogglePermission = (row: PermissionRowDef, key: PermissionKey) => {
    if (disabled) return;
    const next = new Set<PermissionKey>(effectiveState.effectivePerms);
    const isCurrentlyEnabled = next.has(key);

    if (isCurrentlyEnabled) {
      next.delete(key);
      // Disabling view permission also disables dependent write/delete actions on the same row
      if (key === row.viewKey) {
        row.actions.forEach((a) => next.delete(a.key));
      }
    } else {
      next.add(key);
      // Enabling any write/action permission automatically ensures the row's view permission is enabled
      if (key !== row.viewKey) {
        next.add(row.viewKey);
      }
    }

    applyEffectiveSet(next);
  };

  const handleToggleModuleAll = (moduleKeys: PermissionKey[], enableAll: boolean) => {
    if (disabled) return;
    const next = new Set<PermissionKey>(effectiveState.effectivePerms);
    for (const key of moduleKeys) {
      if (enableAll) next.add(key);
      else next.delete(key);
    }
    applyEffectiveSet(next);
  };

  const handleChangeScope = (scopeKey: DataScopeKey, value: DataScope) => {
    if (disabled) return;
    if (props.mode === 'role') {
      props.onChangeScopes({
        ...props.scopes,
        [scopeKey]: value,
      });
      return;
    }

    const nextScopes: Partial<Record<DataScopeKey, DataScope>> = {
      ...(props.overrides?.scopes || {}),
      [scopeKey]: value,
    };
    const normalized = normalizeUserOverridesAgainstRole(
      {
        grant: props.overrides?.grant,
        revoke: props.overrides?.revoke,
        scopes: nextScopes,
        allowedWarehouseIds: props.overrides?.allowedWarehouseIds,
      },
      props.baseRole
    );
    props.onChangeOverrides(normalized);
  };

  const totalOverrides =
    effectiveState.grantCount +
    effectiveState.revokeCount +
    effectiveState.scopeOverrideCount +
    effectiveState.warehouseOverrideCount;

  return (
    <div className="space-y-4">
      {/* Summary Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
          <span className="font-semibold text-slate-900">
            สิทธิ์ที่เปิดใช้งาน {effectiveState.effectivePerms.size}/{ALL_PERMISSION_KEYS.length} รายการ
          </span>
          {!isRoleMode && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span>บทบาทหลัก: {formatRoleShortName(props.baseRole.name)}</span>
              {totalOverrides > 0 ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-semibold text-amber-700">
                    ปรับเฉพาะบุคคล
                    {effectiveState.grantCount > 0 ? ` +${effectiveState.grantCount}` : ''}
                    {effectiveState.revokeCount > 0 ? ` -${effectiveState.revokeCount}` : ''}
                    {effectiveState.scopeOverrideCount > 0
                      ? ` · ขอบเขต ${effectiveState.scopeOverrideCount}`
                      : ''}
                    {effectiveState.warehouseOverrideCount > 0 ? ' · หลายคลัง' : ''}
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="text-slate-400">สืบทอดจากบทบาท 100%</span>
                </>
              )}
            </>
          )}
        </div>

        {!isRoleMode && totalOverrides > 0 && !disabled && (
          <button
            type="button"
            onClick={() => props.onChangeOverrides(undefined)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200/90 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>รีเซ็ตกลับตามบทบาท</span>
          </button>
        )}
      </div>

      {disabled && props.disabledNotice && (
        <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-slate-100/90 border border-slate-200 text-xs text-slate-600">
          <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>{props.disabledNotice}</span>
        </div>
      )}

      {/* 8-Module Granular Permission Matrix matching Sidebar */}
      <div className="space-y-4">
        {PERMISSION_MODULES.map((mod) => {
          const moduleKeys = mod.rows.flatMap((r) => r.actions.map((a) => a.key));
          const enabledInModule = moduleKeys.filter((k) => effectiveState.effectivePerms.has(k)).length;
          const allSelected = enabledInModule === moduleKeys.length;

          return (
            <div
              key={mod.id}
              className="rounded-xl border border-slate-200/90 bg-white overflow-hidden"
            >
              {/* Module Header */}
              <div className="px-3.5 py-2.5 bg-slate-50/90 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h5 className="text-xs font-bold text-slate-900">{mod.title}</h5>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {enabledInModule}/{moduleKeys.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">{mod.description}</p>
                </div>

                {!disabled && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleModuleAll(moduleKeys, !allSelected)}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {allSelected ? 'ล้างหมวดนี้' : 'เลือกทั้งหมด'}
                    </button>
                  </div>
                )}
              </div>

              {/* Compact Permission Rows (40px-44px height) */}
              <div className="divide-y divide-slate-100">
                {mod.rows.map((row) => (
                  <div
                    key={row.id}
                    className="px-3.5 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50/60 transition-colors"
                  >
                    <div className="min-w-0 md:w-56 shrink-0">
                      <div className="text-xs font-semibold text-slate-800 leading-tight">
                        {row.label}
                      </div>
                      <div className="text-[11px] text-slate-400 leading-snug mt-0.5">
                        {row.description}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.actions.map((act) => {
                        const isChecked = effectiveState.effectivePerms.has(act.key);
                        const isGrantedOverride = effectiveState.grantSet.has(act.key);
                        const isRevokedOverride = effectiveState.revokeSet.has(act.key);
                        const isOverridden = isGrantedOverride || isRevokedOverride;

                        let btnClasses =
                          'bg-white text-slate-500 border-slate-200 hover:border-slate-300 hover:text-slate-700';

                        if (isChecked) {
                          if (isGrantedOverride) {
                            btnClasses =
                              'bg-amber-50 text-amber-900 border-amber-400 hover:bg-amber-100/80';
                          } else if (act.tone === 'danger') {
                            btnClasses =
                              'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100/80';
                          } else if (act.tone === 'accent') {
                            btnClasses =
                              'bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100/80';
                          } else {
                            btnClasses =
                              'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100/80';
                          }
                        } else if (isRevokedOverride) {
                          btnClasses =
                            'bg-amber-50/50 text-amber-800 border-amber-300 border-dashed line-through hover:bg-amber-50';
                        }

                        const tooltipText = isRoleMode
                          ? act.label
                          : isGrantedOverride
                          ? `${act.label} (เพิ่มสิทธิ์เฉพาะบุคคล)`
                          : isRevokedOverride
                          ? `${act.label} (ยกเว้นสิทธิ์จากบทบาทเฉพาะบุคคล)`
                          : `${act.label} (สืบทอดจากบทบาท)`;

                        return (
                          <button
                            key={act.key}
                            type="button"
                            disabled={disabled}
                            onClick={() => handleTogglePermission(row, act.key)}
                            title={tooltipText}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-all whitespace-nowrap select-none ${
                              disabled ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                            } ${btnClasses}`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                isChecked
                                  ? isGrantedOverride
                                    ? 'bg-amber-600 border-amber-600 text-white'
                                    : act.tone === 'danger'
                                    ? 'bg-rose-600 border-rose-600 text-white'
                                    : act.tone === 'accent'
                                    ? 'bg-blue-600 border-blue-600 text-white'
                                    : 'bg-emerald-600 border-emerald-600 text-white'
                                  : isRevokedOverride
                                  ? 'border-amber-400 bg-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                            <span>{act.shortLabel}</span>
                            {isOverridden && (
                              <span className="text-[10px] font-bold text-amber-700 no-underline">
                                {isGrantedOverride ? '+' : '−'}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Data Scope Matrix */}
      <div className="rounded-xl border border-slate-200/90 bg-white overflow-hidden">
        <div className="px-3.5 py-2.5 bg-slate-50/90 border-b border-slate-200/80">
          <h5 className="text-xs font-bold text-slate-900">ขอบเขตการมองเห็นข้อมูล (Data Scope)</h5>
          <p className="text-[11px] text-slate-500">
            กำหนดให้เห็นเฉพาะรายการของตนเอง เฉพาะทีมของฉัน (Pre-Order / Motocycle) หรือทั้งบริษัท
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {DATA_SCOPE_DEFS.map((scopeDef) => {
            const currentVal = effectiveState.effectiveScopes[scopeDef.key];
            const isOverridden =
              !isRoleMode && currentVal !== effectiveState.roleScopes[scopeDef.key];

            return (
              <div
                key={scopeDef.key}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-800">{scopeDef.label}</span>
                    {isOverridden && (
                      <span className="text-[11px] font-semibold text-amber-700">
                        · ปรับเฉพาะบุคคล
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{scopeDef.description}</p>
                </div>

                <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg gap-1 shrink-0 self-start sm:self-center">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleChangeScope(scopeDef.key, 'own')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-all whitespace-nowrap ${
                      disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    } ${
                      currentVal === 'own'
                        ? isOverridden
                          ? 'bg-amber-600 text-white shadow-2xs'
                          : 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {scopeDef.ownLabel}
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleChangeScope(scopeDef.key, 'team')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-all whitespace-nowrap ${
                      disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    } ${
                      currentVal === 'team'
                        ? isOverridden
                          ? 'bg-amber-600 text-white shadow-2xs'
                          : 'bg-teal-600 text-white shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {scopeDef.teamLabel}
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleChangeScope(scopeDef.key, 'all')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-all whitespace-nowrap ${
                      disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                    } ${
                      currentVal === 'all'
                        ? isOverridden
                          ? 'bg-amber-600 text-white shadow-2xs'
                          : 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {scopeDef.allLabel}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
