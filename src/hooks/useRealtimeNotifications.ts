import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Order,
  OrderStatus,
  RoleDefinition,
  SheetsConfig,
  StaffUser,
  StoreCheckIn,
} from '../types';
import {
  fetchCheckInsFromSheet,
  fetchOnlineDeliveryPodsFromSheet,
  fetchOrdersFromSheet,
  resolveDomainSpreadsheetId,
} from '../services/googleSheets';
import {
  isSalesMotocycleOrderNumber,
  mapOnlineStatusToSalesStatus,
} from '../utils/onlineOrderCsv';
import { playNotificationChime } from '../utils/audio';
import { isOwnerInUserScope } from '../services/permissions';
import {
  AppNotificationItem,
  NotificationPreferences,
  NotificationSubscriptions,
  buildCheckInEventKey,
  buildOnlinePodEventKey,
  buildSalesOrderCompletedKey,
  createCheckInNotification,
  createOnlinePodNotification,
  createSalesOrderCompletedNotification,
  fireBrowserDesktopNotification,
  getBrowserNotificationPermission,
  getNotificationSubscriptions,
  isBrowserNotificationSupported,
  loadNotificationPrefs,
  loadSeenNotificationKeys,
  loadStoredNotificationFeed,
  saveNotificationPrefs,
  saveSeenNotificationKeys,
  saveStoredNotificationFeed,
} from '../utils/realtimeNotifications';

const POLL_INTERVAL_MS = 25_000;
const VISIBILITY_RESUME_MIN_GAP_MS = 15_000;
const MAX_FEED_ITEMS = 60;

export interface UseRealtimeNotificationsParams {
  isLoggedIn: boolean;
  currentUser: StaffUser | null;
  roleList: RoleDefinition[];
  sheetsConfig: SheetsConfig;
  orders: Order[];
  checkIns: StoreCheckIn[];
  onFreshOrders?: (freshOrders: Order[]) => void;
  onOnlineOrderStatusSynced?: (orderNumber: string, newStatus: OrderStatus) => void;
  onFreshCheckIns?: (freshCheckIns: StoreCheckIn[]) => void;
  onShowToast?: (type: 'success' | 'error' | 'info', title: string, message: string) => void;
}

export interface UseRealtimeNotificationsResult {
  subscriptions: NotificationSubscriptions;
  items: AppNotificationItem[];
  unreadCount: number;
  prefs: NotificationPreferences;
  browserPermission: NotificationPermission | 'unsupported';
  isChecking: boolean;
  lastCheckedAt: number | null;
  checkNow: () => Promise<void>;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  toggleSound: () => void;
  toggleAutoSync: () => void;
  toggleBrowserNotif: () => Promise<void>;
  markOrderSeenLocally: (order: Order) => void;
  markCheckInSeenLocally: (ci: StoreCheckIn) => void;
}

export function useRealtimeNotifications({
  isLoggedIn,
  currentUser,
  roleList,
  sheetsConfig,
  orders,
  checkIns,
  onFreshOrders,
  onOnlineOrderStatusSynced,
  onFreshCheckIns,
  onShowToast,
}: UseRealtimeNotificationsParams): UseRealtimeNotificationsResult {
  const userKey = currentUser?.id || currentUser?.email || '';

  const subscriptions = useMemo(
    () => getNotificationSubscriptions(currentUser, roleList),
    [currentUser, roleList]
  );

  const [prefs, setPrefs] = useState<NotificationPreferences>(() => loadNotificationPrefs());
  const [items, setItems] = useState<AppNotificationItem[]>(() =>
    userKey ? loadStoredNotificationFeed(userKey) : []
  );
  const [browserPermission, setBrowserPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getBrowserNotificationPermission());
  const [isChecking, setIsChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  const seenKeysRef = useRef<Set<string>>(
    userKey ? loadSeenNotificationKeys(userKey) : new Set()
  );
  const seededRef = useRef<{ orders: boolean; pods: boolean; checkins: boolean }>({
    orders: false,
    pods: false,
    checkins: false,
  });
  const inFlightRef = useRef(false);
  const lastPollStartedRef = useRef(0);
  const activeUserKeyRef = useRef(userKey);

  // Latest callbacks in refs to keep polling closure clean & stable
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const sheetsConfigRef = useRef(sheetsConfig);
  sheetsConfigRef.current = sheetsConfig;
  const onFreshOrdersRef = useRef(onFreshOrders);
  onFreshOrdersRef.current = onFreshOrders;
  const onOnlineOrderStatusSyncedRef = useRef(onOnlineOrderStatusSynced);
  onOnlineOrderStatusSyncedRef.current = onOnlineOrderStatusSynced;
  const currentUserRoleRef = useRef(currentUser?.role);
  currentUserRoleRef.current = currentUser?.role;
  const onFreshCheckInsRef = useRef(onFreshCheckIns);
  onFreshCheckInsRef.current = onFreshCheckIns;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  // Reset per-user state when active user changes
  useEffect(() => {
    activeUserKeyRef.current = userKey;
    if (!userKey) {
      setItems([]);
      seenKeysRef.current = new Set();
      seededRef.current = { orders: false, pods: false, checkins: false };
      setLastCheckedAt(null);
      return;
    }

    setItems(loadStoredNotificationFeed(userKey));
    seenKeysRef.current = loadSeenNotificationKeys(userKey);
    seededRef.current = { orders: false, pods: false, checkins: false };
    setBrowserPermission(getBrowserNotificationPermission());
  }, [userKey]);

  // Silently pre-seed keys from already-loaded local orders/check-ins so initial hydration never floods
  useEffect(() => {
    if (!userKey || !subscriptions.hasAny) return;
    let mutated = false;
    if (subscriptions.watchDeliveries && orders.length > 0 && !seededRef.current.orders) {
      for (const ord of orders) {
        if (ord.status === 'completed') {
          const key = buildSalesOrderCompletedKey(ord);
          if (!seenKeysRef.current.has(key)) {
            seenKeysRef.current.add(key);
            mutated = true;
          }
        }
      }
    }
    if (subscriptions.watchCheckIns && checkIns.length > 0 && !seededRef.current.checkins) {
      for (const ci of checkIns) {
        const key = buildCheckInEventKey(ci);
        if (!seenKeysRef.current.has(key)) {
          seenKeysRef.current.add(key);
          mutated = true;
        }
      }
    }
    if (mutated) {
      saveSeenNotificationKeys(userKey, seenKeysRef.current);
    }
  }, [userKey, subscriptions.hasAny, subscriptions.watchDeliveries, subscriptions.watchCheckIns, orders, checkIns]);

  const markOrderSeenLocally = useCallback(
    (order: Order) => {
      if (!activeUserKeyRef.current) return;
      const key = buildSalesOrderCompletedKey(order);
      if (!seenKeysRef.current.has(key)) {
        seenKeysRef.current.add(key);
        saveSeenNotificationKeys(activeUserKeyRef.current, seenKeysRef.current);
      }
    },
    []
  );

  const markCheckInSeenLocally = useCallback(
    (ci: StoreCheckIn) => {
      if (!activeUserKeyRef.current) return;
      const key = buildCheckInEventKey(ci);
      if (!seenKeysRef.current.has(key)) {
        seenKeysRef.current.add(key);
        saveSeenNotificationKeys(activeUserKeyRef.current, seenKeysRef.current);
      }
    },
    []
  );

  const runPoll = useCallback(
    async (options?: { manual?: boolean }) => {
      const cfg = sheetsConfigRef.current;
      const currentKey = activeUserKeyRef.current;
      if (!isLoggedIn || !currentKey || !cfg?.spreadsheetId || !subscriptions.hasAny) {
        return;
      }
      if (inFlightRef.current) return;
      if (!options?.manual && typeof document !== 'undefined' && document.hidden) {
        return;
      }

      inFlightRef.current = true;
      lastPollStartedRef.current = Date.now();
      setIsChecking(true);

      try {
        const tasks: {
          orders?: Promise<Order[] | null>;
          pods?: Promise<import('../types').OnlineDeliveryPodRecord[] | null>;
          checkins?: Promise<StoreCheckIn[] | null>;
        } = {};

        const salesSpreadsheetId = resolveDomainSpreadsheetId(cfg, 'sales');
        const onlineOpsSpreadsheetId = resolveDomainSpreadsheetId(cfg, 'onlineOps');

        if (subscriptions.watchDeliveries) {
          // Sales Motocycle reads exclusively from Total_DB_Online (never Total_DB_Sales)
          tasks.orders =
            currentUserRoleRef.current === 'sales_motorcycle'
              ? Promise.resolve(null)
              : fetchOrdersFromSheet(cfg).catch(() => null);
          tasks.pods = onlineOpsSpreadsheetId
            ? fetchOnlineDeliveryPodsFromSheet(onlineOpsSpreadsheetId).catch(() => null)
            : Promise.resolve(null);
        }
        if (subscriptions.watchCheckIns) {
          tasks.checkins = salesSpreadsheetId
            ? fetchCheckInsFromSheet(salesSpreadsheetId).catch(() => null)
            : Promise.resolve(null);
        }

        const [fetchedOrders, fetchedPods, fetchedCheckIns] = await Promise.all([
          tasks.orders ?? Promise.resolve(null),
          tasks.pods ?? Promise.resolve(null),
          tasks.checkins ?? Promise.resolve(null),
        ]);

        // Abort if user switched/logged out mid-request
        if (activeUserKeyRef.current !== currentKey) {
          return;
        }

        const newlyDetected: AppNotificationItem[] = [];
        let seenMutated = false;
        let hasNewCompletedOrder = false;
        let hasNewCheckIn = false;

        // 1) Sales orders completed
        if (Array.isArray(fetchedOrders)) {
          const isBaseline = !seededRef.current.orders;
          for (const ord of fetchedOrders) {
            if (ord.status !== 'completed') continue;
            const key = buildSalesOrderCompletedKey(ord);
            if (!seenKeysRef.current.has(key)) {
              seenKeysRef.current.add(key);
              seenMutated = true;
              if (!isBaseline) {
                newlyDetected.push(createSalesOrderCompletedNotification(ord));
                hasNewCompletedOrder = true;
              }
            }
          }
          seededRef.current.orders = true;
          if (hasNewCompletedOrder && onFreshOrdersRef.current) {
            onFreshOrdersRef.current(fetchedOrders);
          }
        }

        // 2) Online Delivery PODs (3B completed + 3C deferred/cancelled)
        if (Array.isArray(fetchedPods)) {
          const isBaseline = !seededRef.current.pods;
          for (const pod of fetchedPods) {
            if (
              pod.status !== 'completed' &&
              pod.status !== 'deferred' &&
              pod.status !== 'cancelled'
            ) {
              continue;
            }
            const key = buildOnlinePodEventKey(pod);
            if (!seenKeysRef.current.has(key)) {
              seenKeysRef.current.add(key);
              seenMutated = true;
              if (!isBaseline) {
                newlyDetected.push(createOnlinePodNotification(pod));
                if (
                  isSalesMotocycleOrderNumber(pod.orderNumber) &&
                  onOnlineOrderStatusSyncedRef.current
                ) {
                  onOnlineOrderStatusSyncedRef.current(
                    pod.orderNumber,
                    mapOnlineStatusToSalesStatus(pod.status)
                  );
                }
              }
            }
          }
          seededRef.current.pods = true;
        }

        // 3) Store Check-ins
        if (Array.isArray(fetchedCheckIns)) {
          const isBaseline = !seededRef.current.checkins;
          for (const ci of fetchedCheckIns) {
            const key = buildCheckInEventKey(ci);
            if (!seenKeysRef.current.has(key)) {
              seenKeysRef.current.add(key);
              seenMutated = true;
              if (
                !isBaseline &&
                isOwnerInUserScope(
                  currentUser,
                  'sales',
                  { id: ci.salespersonId, name: ci.salespersonName },
                  undefined,
                  roleList
                )
              ) {
                newlyDetected.push(createCheckInNotification(ci));
                hasNewCheckIn = true;
              }
            }
          }
          seededRef.current.checkins = true;
          if (hasNewCheckIn && onFreshCheckInsRef.current) {
            onFreshCheckInsRef.current(fetchedCheckIns);
          }
        }

        if (seenMutated) {
          saveSeenNotificationKeys(currentKey, seenKeysRef.current);
        }

        if (newlyDetected.length > 0) {
          // Sort newest first
          newlyDetected.sort((a, b) => {
            const ta = Date.parse(a.timestamp) || 0;
            const tb = Date.parse(b.timestamp) || 0;
            return tb - ta;
          });

          setItems((prev) => {
            const existingIds = new Set(prev.map((item) => item.id));
            const uniqueNew = newlyDetected.filter((item) => !existingIds.has(item.id));
            if (uniqueNew.length === 0) return prev;
            const merged = [...uniqueNew, ...prev].slice(0, MAX_FEED_ITEMS);
            saveStoredNotificationFeed(currentKey, merged);
            return merged;
          });

          const activePrefs = prefsRef.current;

          // Sound chime
          if (activePrefs.soundEnabled) {
            const hasWarning = newlyDetected.some((n) => n.severity === 'warning');
            playNotificationChime(hasWarning ? 'alert' : 'success');
          }

          // In-app toast (summarized if >= 2 to avoid spam)
          if (onShowToastRef.current) {
            if (newlyDetected.length === 1) {
              const only = newlyDetected[0];
              const toastType =
                only.type === 'online_pod_issue'
                  ? 'error'
                  : only.severity === 'success'
                  ? 'success'
                  : 'info';
              onShowToastRef.current(toastType, only.title, only.subtitle);
            } else {
              const first = newlyDetected[0];
              const hasIssue = newlyDetected.some((n) => n.type === 'online_pod_issue');
              onShowToastRef.current(
                hasIssue ? 'error' : 'info',
                `แจ้งเตือนใหม่ ${newlyDetected.length} รายการ`,
                `${first.title} และอีก ${newlyDetected.length - 1} รายการ`
              );
            }
          }

          // Optional browser notification (user opted in)
          if (
            activePrefs.browserNotifEnabled &&
            getBrowserNotificationPermission() === 'granted'
          ) {
            if (newlyDetected.length === 1) {
              const only = newlyDetected[0];
              fireBrowserDesktopNotification(only.title, only.subtitle, only.id);
            } else {
              const first = newlyDetected[0];
              fireBrowserDesktopNotification(
                `แจ้งเตือนใหม่ ${newlyDetected.length} รายการ`,
                `${first.title} และอีก ${newlyDetected.length - 1} รายการ`,
                `iora-batch-${Date.now()}`
              );
            }
          }
        }

        setLastCheckedAt(Date.now());
      } finally {
        inFlightRef.current = false;
        setIsChecking(false);
      }
    },
    [isLoggedIn, subscriptions.hasAny, subscriptions.watchDeliveries, subscriptions.watchCheckIns]
  );

  // Initial silent baseline poll + 25s interval + visibilitychange resume
  useEffect(() => {
    if (!isLoggedIn || !userKey || !sheetsConfig?.spreadsheetId || !subscriptions.hasAny) {
      return;
    }

    // Establish silent remote baseline shortly after login so first tick is ready
    const bootstrapTimer = window.setTimeout(() => {
      void runPoll();
    }, 2500);

    let intervalId: number | null = null;
    if (prefs.autoSyncEnabled) {
      intervalId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        void runPoll();
      }, POLL_INTERVAL_MS);
    }

    const handleVisibilityChange = () => {
      if (typeof document === 'undefined' || document.hidden) return;
      if (!prefsRef.current.autoSyncEnabled) return;
      const elapsed = Date.now() - lastPollStartedRef.current;
      if (elapsed >= VISIBILITY_RESUME_MIN_GAP_MS) {
        void runPoll();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(bootstrapTimer);
      if (intervalId !== null) window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    isLoggedIn,
    userKey,
    sheetsConfig?.spreadsheetId,
    sheetsConfig?.salesSpreadsheetId,
    sheetsConfig?.onlineOpsSpreadsheetId,
    subscriptions.hasAny,
    prefs.autoSyncEnabled,
    runPoll,
  ]);

  const checkNow = useCallback(async () => {
    await runPoll({ manual: true });
  }, [runPoll]);

  const markAsRead = useCallback((id: string) => {
    setItems((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if (item.id === id && !item.read) {
          changed = true;
          return { ...item, read: true };
        }
        return item;
      });
      if (changed && activeUserKeyRef.current) {
        saveStoredNotificationFeed(activeUserKeyRef.current, next);
      }
      return changed ? next : prev;
    });
  }, []);

  const markAllAsRead = useCallback(() => {
    setItems((prev) => {
      const hasUnread = prev.some((i) => !i.read);
      if (!hasUnread) return prev;
      const next = prev.map((i) => ({ ...i, read: true }));
      if (activeUserKeyRef.current) {
        saveStoredNotificationFeed(activeUserKeyRef.current, next);
      }
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setItems([]);
    if (activeUserKeyRef.current) {
      saveStoredNotificationFeed(activeUserKeyRef.current, []);
    }
  }, []);

  const toggleSound = useCallback(() => {
    setPrefs((prev) => {
      const next = { ...prev, soundEnabled: !prev.soundEnabled };
      saveNotificationPrefs(next);
      if (next.soundEnabled) {
        playNotificationChime('success');
      }
      return next;
    });
  }, []);

  const toggleAutoSync = useCallback(() => {
    setPrefs((prev) => {
      const next = { ...prev, autoSyncEnabled: !prev.autoSyncEnabled };
      saveNotificationPrefs(next);
      return next;
    });
  }, []);

  const toggleBrowserNotif = useCallback(async () => {
    if (prefsRef.current.browserNotifEnabled) {
      setPrefs((prev) => {
        const next = { ...prev, browserNotifEnabled: false };
        saveNotificationPrefs(next);
        return next;
      });
      return;
    }

    if (!isBrowserNotificationSupported()) {
      setBrowserPermission('unsupported');
      onShowToastRef.current?.(
        'info',
        'เบราว์เซอร์ไม่รองรับแจ้งเตือนมุมจอ',
        'ระบบยังคงแจ้งเตือนในแอปและเสียงเตือนให้ตามปกติ'
      );
      return;
    }

    const currentPerm = getBrowserNotificationPermission();
    if (currentPerm === 'denied') {
      setBrowserPermission('denied');
      onShowToastRef.current?.(
        'info',
        'เบราว์เซอร์ปิดกั้นการแจ้งเตือนไว้',
        'กรุณาอนุญาตการแจ้งเตือนที่ไอคอนแม่กุญแจบนแถบ URL ของเบราว์เซอร์'
      );
      return;
    }

    if (currentPerm === 'default') {
      try {
        const result = await window.Notification.requestPermission();
        setBrowserPermission(result);
        if (result !== 'granted') {
          onShowToastRef.current?.(
            'info',
            'ไม่ได้เปิดแจ้งเตือนมุมจอ',
            'คุณยังสามารถรับแจ้งเตือนผ่านกระดิ่งในแอปได้ตามปกติ'
          );
          return;
        }
      } catch {
        return;
      }
    } else {
      setBrowserPermission('granted');
    }

    setPrefs((prev) => {
      const next = { ...prev, browserNotifEnabled: true };
      saveNotificationPrefs(next);
      return next;
    });
    onShowToastRef.current?.(
      'success',
      'เปิดแจ้งเตือนมุมจอแล้ว',
      'ระบบจะแจ้งเตือนเมื่อมีออเดอร์จัดส่งสำเร็จหรือเช็คอินใหม่แม้สลับแท็บอยู่'
    );
  }, []);

  const unreadCount = useMemo(
    () => items.reduce((sum, item) => sum + (item.read ? 0 : 1), 0),
    [items]
  );

  return {
    subscriptions,
    items,
    unreadCount,
    prefs,
    browserPermission,
    isChecking,
    lastCheckedAt,
    checkNow,
    markAsRead,
    markAllAsRead,
    clearAll,
    toggleSound,
    toggleAutoSync,
    toggleBrowserNotif,
    markOrderSeenLocally,
    markCheckInSeenLocally,
  };
}
