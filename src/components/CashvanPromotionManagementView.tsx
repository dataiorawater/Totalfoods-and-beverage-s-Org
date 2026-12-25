import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Tag } from 'lucide-react';
import type { CashvanPromotion, Product, Route, StaffUser, WarehouseRecord } from '../types';
import {
  deleteCashvanPromotionRecord,
  fetchCashvanSnapshotFromCloud,
  loadLocalCashvanSnapshot,
  subscribeCashvanRealtime,
  upsertCashvanPromotionRecord,
} from '../services/cashvanService';
import { CashvanPromotionStudioTab } from './CashvanPromotionStudioTab';

interface CashvanPromotionManagementViewProps {
  currentUser: StaffUser;
  products: Product[];
  warehouses: WarehouseRecord[];
  routes: Route[];
  canManage: boolean;
  onShowToast?: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    message?: string
  ) => void;
}

export const CashvanPromotionManagementView: React.FC<CashvanPromotionManagementViewProps> = ({
  currentUser,
  products,
  warehouses,
  routes,
  canManage,
  onShowToast,
}) => {
  const initialLocal = useMemo(() => loadLocalCashvanSnapshot(), []);
  const [promotions, setPromotions] = useState<CashvanPromotion[]>(initialLocal.promotions);
  const [isSyncing, setIsSyncing] = useState(false);

  const syncPromotionsFromCloud = useCallback(async () => {
    setIsSyncing(true);
    try {
      const { snapshot } = await fetchCashvanSnapshotFromCloud();
      setPromotions(snapshot.promotions);
    } finally {
      setIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncPromotionsFromCloud();
    const unsub = subscribeCashvanRealtime(() => {
      void fetchCashvanSnapshotFromCloud().then(({ snapshot }) => {
        setPromotions(snapshot.promotions);
      });
    });
    return unsub;
  }, [syncPromotionsFromCloud]);

  const handleSavePromotion = async (promo: CashvanPromotion) => {
    const exists = promotions.some((p) => p.id === promo.id);
    const next = exists
      ? promotions.map((p) => (p.id === promo.id ? promo : p))
      : [promo, ...promotions];
    setPromotions(next);
    await upsertCashvanPromotionRecord(promo, next, currentUser.name);
    onShowToast?.('success', `บันทึกโปรโมชั่น "${promo.name}" แล้ว`);
  };

  const handleDeletePromotion = async (promoId: string) => {
    const next = promotions.filter((p) => p.id !== promoId);
    setPromotions(next);
    await deleteCashvanPromotionRecord(promoId, next, currentUser.name);
    onShowToast?.('info', 'ลบโปรโมชั่นเรียบร้อย');
  };

  const handleToggleActive = async (promoId: string, nextActive: boolean) => {
    const target = promotions.find((p) => p.id === promoId);
    if (!target) return;
    const nowIso = new Date().toISOString();
    const updatedPromo: CashvanPromotion = {
      ...target,
      isActive: nextActive,
      updatedAt: nowIso,
    };
    const next = promotions.map((p) => (p.id === promoId ? updatedPromo : p));
    setPromotions(next);
    await upsertCashvanPromotionRecord(updatedPromo, next, currentUser.name);
  };

  return (
    <div className="space-y-5">
      <div className="nordic-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="page-header-icon w-10 h-10 rounded-xl flex items-center justify-center shrink-0">
            <Tag className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 truncate">
              จัดการเซ็ตโปรโมชั่น (หน่วยรถขายเงินสด)
            </h2>
            <p className="text-xs text-slate-500">
              กำหนดเซ็ตคละสินค้า ราคาเหมา ซื้อแถม ราคาขั้นบันได และส่วนลดท้ายบิล พร้อมซิงค์เข้าหน้าขายหน้ารถอัตโนมัติ
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isSyncing}
          onClick={() => void syncPromotionsFromCloud()}
          className="nordic-btn-soft px-3.5 py-2 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          ซิงค์โปรโมชั่น
        </button>
      </div>

      <CashvanPromotionStudioTab
        promotions={promotions}
        products={products}
        warehouses={warehouses}
        routes={routes}
        currentUser={currentUser}
        canManage={canManage}
        onSavePromotion={handleSavePromotion}
        onDeletePromotion={handleDeletePromotion}
        onToggleActive={handleToggleActive}
      />
    </div>
  );
};
