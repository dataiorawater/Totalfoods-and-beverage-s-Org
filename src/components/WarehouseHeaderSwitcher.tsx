import React, { useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronDown, ChevronUp, Globe2, Settings2, Warehouse } from 'lucide-react';
import type { WarehouseRecord } from '../types';
import {
  ALL_WAREHOUSES_SCOPE,
  getWarehouseById,
  getWarehouseColorOption,
} from '../services/warehouseService';

interface WarehouseHeaderSwitcherProps {
  warehouses: WarehouseRecord[];
  activeScope: string;
  canSwitchAll: boolean;
  allowedWarehouseIds?: string[] | null;
  canManageWarehouses: boolean;
  onSelectScope: (scope: string) => void;
  onOpenWarehouseManagement?: () => void;
  variant?: 'header' | 'sidebar' | 'sidebar-collapsed' | 'mobile-drawer';
  onAfterAction?: () => void;
}

export const WarehouseHeaderSwitcher: React.FC<WarehouseHeaderSwitcherProps> = ({
  warehouses,
  activeScope,
  canSwitchAll,
  allowedWarehouseIds,
  canManageWarehouses,
  onSelectScope,
  onOpenWarehouseManagement,
  variant = 'header',
  onAfterAction,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen]);

  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const visibleWarehouses =
    canSwitchAll || !allowedWarehouseIds
      ? activeWarehouses
      : activeWarehouses.filter((w) => allowedWarehouseIds.includes(w.id));
  const canSwitch = canSwitchAll || visibleWarehouses.length > 1;
  const isAllSelected = activeScope === ALL_WAREHOUSES_SCOPE && canSwitch;
  const currentWh = isAllSelected ? null : getWarehouseById(warehouses, activeScope);
  const currentTone = currentWh ? getWarehouseColorOption(currentWh.colorTone) : null;

  const displayLabel = isAllSelected
    ? canSwitchAll
      ? 'ทุกคลัง (ภาพรวม)'
      : `${visibleWarehouses.length} คลังที่ดูแล`
    : currentWh?.shortName || 'คลังหลัก';

  const handleChooseScope = (scope: string) => {
    onSelectScope(scope);
    setIsOpen(false);
    onAfterAction?.();
  };

  const handleOpenManagement = () => {
    setIsOpen(false);
    onAfterAction?.();
    onOpenWarehouseManagement?.();
  };

  // --- Non-switchable (single warehouse) static status ---
  if (!canSwitch) {
    const staticTitle = `คลังสินค้าประจำตัว: ${currentWh?.name || 'คลังหลัก'} (${currentWh?.code || 'WH-MAIN'})`;

    if (variant === 'sidebar-collapsed') {
      return (
        <div
          id="sidebar-warehouse-static-badge-collapsed"
          className="w-10 h-10 rounded-xl bg-white/[0.08] border border-white/[0.14] flex items-center justify-center relative text-white shrink-0"
          title={staticTitle}
        >
          <Warehouse className="w-4 h-4 text-[#E6B86A]" />
          <span
            className={`absolute bottom-1.5 right-1.5 w-2 h-2 rounded-full ring-1 ring-[#12376A] ${
              currentTone?.dotClass || 'bg-blue-400'
            }`}
          />
        </div>
      );
    }

    if (variant === 'sidebar') {
      return (
        <div
          id="sidebar-warehouse-static-badge"
          className="w-full py-2 px-3 rounded-xl bg-white/[0.08] border border-white/[0.12] flex items-center justify-between gap-2 text-xs font-medium text-blue-100/90"
          title={staticTitle}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Warehouse className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />
            <span className="truncate font-semibold text-white">{currentWh?.shortName || 'คลังหลัก'}</span>
          </span>
          <span className="text-[10px] text-blue-200/60 font-mono shrink-0">
            {currentWh?.code || 'WH-MAIN'}
          </span>
        </div>
      );
    }

    if (variant === 'mobile-drawer') {
      return (
        <div
          id="mobile-warehouse-static-badge"
          className="w-full py-2.5 px-3.5 rounded-xl bg-white/[0.08] border border-white/[0.12] flex items-center justify-between gap-2 text-xs font-semibold text-white"
          title={staticTitle}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Warehouse className="w-4 h-4 text-[#E6B86A] shrink-0" />
            <span className="truncate">{currentWh?.shortName || 'คลังหลัก'}</span>
          </span>
          <span className="text-[10px] text-blue-200/70 font-mono shrink-0">
            {currentWh?.code || 'WH-MAIN'}
          </span>
        </div>
      );
    }

    return (
      <div
        id="header-warehouse-static-badge"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.1] border border-white/[0.15] text-white text-xs font-semibold max-w-[130px] sm:max-w-[190px] shrink-0"
        title={staticTitle}
      >
        <Warehouse className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />
        <span className="truncate">{currentWh?.shortName || 'คลังหลัก'}</span>
      </div>
    );
  }

  // --- Switchable mobile-drawer variant (inline accordion so it never clips inside drawer) ---
  if (variant === 'mobile-drawer') {
    return (
      <div ref={containerRef} className="w-full space-y-1.5">
        <button
          id="mobile-warehouse-switcher-btn"
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className={`w-full py-2.5 px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
            isAllSelected
              ? 'bg-[#C98A2E]/20 border-[#C98A2E]/50 text-amber-100 hover:bg-[#C98A2E]/30'
              : 'bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.14] text-white'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {isAllSelected ? (
              <Globe2 className="w-4 h-4 text-[#E6B86A] shrink-0" />
            ) : (
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-white/30 ${
                  currentTone?.dotClass || 'bg-blue-400'
                }`}
              />
            )}
            <span className="truncate">{displayLabel}</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-blue-200/80 shrink-0 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isOpen && (
          <div
            role="listbox"
            className="w-full rounded-xl bg-[#0B2347] border border-white/[0.14] p-1.5 space-y-1"
          >
            <button
              type="button"
              onClick={() => handleChooseScope(ALL_WAREHOUSES_SCOPE)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                isAllSelected
                  ? 'bg-white/[0.16] text-white font-bold'
                  : 'text-blue-100/85 hover:bg-white/[0.08] font-medium'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Globe2 className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />
                <span className="truncate">
                  {canSwitchAll
                    ? 'ทุกคลัง (ภาพรวม)'
                    : `คลังที่ดูแล (${visibleWarehouses.length} คลัง)`}
                </span>
              </span>
              {isAllSelected && <Check className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />}
            </button>

            <div className="border-t border-white/[0.1] my-0.5" />

            {visibleWarehouses.map((wh) => {
              const selected = !isAllSelected && activeScope === wh.id;
              const tone = getWarehouseColorOption(wh.colorTone);
              return (
                <button
                  key={wh.id}
                  type="button"
                  onClick={() => handleChooseScope(wh.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-white/[0.16] text-white font-bold'
                      : 'text-blue-100/85 hover:bg-white/[0.08] font-medium'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${tone.swatchClass}`} />
                    <span className="truncate">{wh.shortName}</span>
                  </span>
                  {selected && <Check className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />}
                </button>
              );
            })}

            {canManageWarehouses && onOpenWarehouseManagement && (
              <>
                <div className="border-t border-white/[0.1] my-0.5" />
                <button
                  type="button"
                  onClick={handleOpenManagement}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-[#E6B86A] hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>จัดการคลังสินค้า</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  // --- Switchable desktop sidebar / collapsed / header variants ---
  const switcherTitle = canSwitchAll
    ? 'สลับมุมมองคลังสินค้า (ทุกคลัง)'
    : `สลับมุมมองคลังสินค้าที่ดูแล (${visibleWarehouses.length} คลัง)`;

  const popoverPositionClass =
    variant === 'sidebar'
      ? 'bottom-full left-0 mb-2 w-64'
      : variant === 'sidebar-collapsed'
      ? 'left-full bottom-0 ml-3 w-64'
      : 'right-0 mt-2 w-64 sm:w-72';

  return (
    <div
      ref={containerRef}
      className={`relative ${variant === 'sidebar' ? 'w-full' : 'shrink-0'}`}
    >
      {variant === 'sidebar-collapsed' ? (
        <button
          id="sidebar-warehouse-switcher-btn-collapsed"
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          title={`${displayLabel} — ${switcherTitle}`}
          className={`w-10 h-10 rounded-xl border flex items-center justify-center relative transition-all cursor-pointer ${
            isAllSelected
              ? 'bg-[#C98A2E]/20 border-[#C98A2E]/50 text-amber-100 hover:bg-[#C98A2E]/30'
              : 'bg-white/[0.1] border-white/[0.16] text-white hover:bg-white/[0.16]'
          }`}
        >
          {isAllSelected ? (
            <Globe2 className="w-4 h-4 text-[#E6B86A]" />
          ) : (
            <>
              <Warehouse className="w-4 h-4 text-blue-100" />
              <span
                className={`absolute bottom-1.5 right-1.5 w-2 h-2 rounded-full ring-1 ring-[#12376A] ${
                  currentTone?.dotClass || 'bg-blue-400'
                }`}
              />
            </>
          )}
        </button>
      ) : variant === 'sidebar' ? (
        <button
          id="sidebar-warehouse-switcher-btn"
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          title={switcherTitle}
          className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-all cursor-pointer ${
            isAllSelected
              ? 'bg-[#C98A2E]/20 border-[#C98A2E]/50 text-amber-100 hover:bg-[#C98A2E]/30'
              : 'bg-white/[0.1] border-white/[0.16] text-white hover:bg-white/[0.16]'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {isAllSelected ? (
              <Globe2 className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />
            ) : (
              <span
                className={`w-2 h-2 rounded-full shrink-0 ring-2 ring-white/30 ${
                  currentTone?.dotClass || 'bg-blue-400'
                }`}
              />
            )}
            <span className="truncate">{displayLabel}</span>
          </span>
          <ChevronUp
            className={`w-3.5 h-3.5 text-blue-200/80 shrink-0 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      ) : (
        <button
          id="header-warehouse-switcher-btn"
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          title={switcherTitle}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer max-w-[155px] sm:max-w-[220px] ${
            isAllSelected
              ? 'bg-[#C98A2E]/20 border-[#C98A2E]/50 text-amber-100 hover:bg-[#C98A2E]/30'
              : 'bg-white/[0.12] border-white/[0.2] text-white hover:bg-white/[0.18]'
          }`}
        >
          {isAllSelected ? (
            <Globe2 className="w-3.5 h-3.5 text-[#E6B86A] shrink-0" />
          ) : (
            <span
              className={`w-2 h-2 rounded-full shrink-0 ring-2 ring-white/30 ${
                currentTone?.dotClass || 'bg-blue-400'
              }`}
            />
          )}
          <span className="truncate">{displayLabel}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-blue-200/80 shrink-0 transition-transform ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      )}

      {isOpen && (
        <div
          role="listbox"
          className={`absolute ${popoverPositionClass} rounded-2xl bg-white dark:bg-[#0D1E38] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden z-[4500]`}
        >
          <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[#1D5297]" />
              {canSwitchAll ? 'เลือกคลังสินค้าที่แสดง' : 'คลังสินค้าที่คุณดูแล'}
            </span>
            <span className="text-[10px] font-bold text-slate-400 tabular-nums">
              {visibleWarehouses.length} คลัง
            </span>
          </div>

          <div className="p-1.5 max-h-72 overflow-y-auto space-y-0.5">
            {/* Consolidated Warehouses option */}
            <button
              type="button"
              id="warehouse-option-all"
              onClick={() => handleChooseScope(ALL_WAREHOUSES_SCOPE)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                isAllSelected
                  ? 'bg-[#12376A] text-white font-bold'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe2
                  className={`w-4 h-4 shrink-0 ${
                    isAllSelected ? 'text-[#E6B86A]' : 'text-[#C98A2E]'
                  }`}
                />
                <div className="min-w-0">
                  <div className="truncate">
                    {canSwitchAll
                      ? 'ทุกคลัง (ภาพรวมทั้งบริษัท)'
                      : `คลังที่ดูแลทั้งหมด (${visibleWarehouses.length} คลัง)`}
                  </div>
                  <div
                    className={`text-[10px] truncate ${
                      isAllSelected ? 'text-blue-200' : 'text-slate-400'
                    }`}
                  >
                    {canSwitchAll
                      ? 'รวมข้อมูลทุกคลังสินค้าเข้าด้วยกัน'
                      : 'รวมข้อมูลเฉพาะคลังที่ได้รับสิทธิ์ดูแล'}
                  </div>
                </div>
              </div>
              {isAllSelected && <Check className="w-4 h-4 shrink-0 text-[#E6B86A]" />}
            </button>

            <div className="my-1 border-t border-slate-100 dark:border-slate-700/60" />

            {visibleWarehouses.map((wh) => {
              const selected = !isAllSelected && activeScope === wh.id;
              const tone = getWarehouseColorOption(wh.colorTone);
              return (
                <button
                  key={wh.id}
                  type="button"
                  id={`warehouse-option-${wh.id}`}
                  onClick={() => handleChooseScope(wh.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-blue-50 dark:bg-[#1D5297]/30 text-[#12376A] dark:text-white font-bold ring-1 ring-[#1D5297]/30'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${tone.swatchClass}`} />
                    <div className="min-w-0">
                      <div className="truncate flex items-center gap-1.5">
                        <span>{wh.shortName}</span>
                        {wh.isMain && (
                          <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                            หลัก
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate font-mono">
                        {wh.code} · {wh.name}
                      </div>
                    </div>
                  </div>
                  {selected && <Check className="w-4 h-4 shrink-0 text-[#1D5297] dark:text-blue-300" />}
                </button>
              );
            })}
          </div>

          {canManageWarehouses && onOpenWarehouseManagement && (
            <div className="p-1.5 border-t border-slate-100 dark:border-slate-700/60 bg-slate-50/70 dark:bg-slate-800/50">
              <button
                type="button"
                onClick={handleOpenManagement}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-[#1D5297] dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                จัดการคลังสินค้า / เพิ่มสาขาใหม่
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
