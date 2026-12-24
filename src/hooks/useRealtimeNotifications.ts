import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RealtimeChannel } from '@supabase/supabase-js';
import { OrderStatus, RoleDefinition, StaffUser } from '../types';
import { mapOnlineStatusToSalesStatus } from '../utils/onlineOrderCsv';
import { playNotificationChime } from '../utils/audio';
import { computeEffectiveAccess } from '../services/permissions';
import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseClient';
import {
  SupabaseNotificationRow,
  SupabaseNotificationUserState,
  fetchNotificationUserState,
  fetchRecentNotifications,
  isSupabaseMissingTableError,
  upsertNotificationUserState,
} from '../services/notificationService';
import {
  fetchWebPushServerConfig,
  getActivePushSubscription,
  isIOSDevice,
  isStandalonePWA,
  isWebPushSupported,
  subscribeCurrentDeviceToWebPush,
  syncExistingPushSubscriptionMetadata,
  unsubscribeCurrentDeviceFromWebPush,
} from '../services/webPushService';
import {
  AppNotificationItem,
  NotificationPreferences,
  NotificationSubscriptions,
  canUserReceiveSupabaseNotification,
  fireBrowserDesktopNotification,
  getBrowserNotificationPermission,
  getNotificationSubscriptions,
  isBrowserNotificationSupported,
  isRowClearedByUser,
  loadNotificationPrefs,
  mapSupabaseRowToNotificationItem,
  saveNotificationPrefs,
} from '../utils/realtimeNotifications';

const MAX_FEED_ITEMS = 60;
const FETCH_LIMIT = 100;

export interface UseRealtimeNotificationsParams {
  isLoggedIn: boolean;
  currentUser: StaffUser | null;
  roleList: RoleDefinition[];
  activeTab?: string;
  onOnlineOrderStatusSynced?: (orderNumber: string, newStatus: OrderStatus) => void;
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
  schemaMissing: boolean;
  isSupabaseConfigured: boolean;
  webPushSupported: boolean;
  webPushConfigured: boolean;
  webPushSubscribed: boolean;
  webPushBusy: boolean;
  webPushNeedsIOSHomeScreen: boolean;
  checkNow: () => Promise<void>;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  toggleSound: () => void;
  toggleAutoSync: () => void;
  toggleBrowserNotif: () => Promise<void>;
  toggleWebPush: () => Promise<void>;
}

export function useRealtimeNotifications({
  isLoggedIn,
  currentUser,
  roleList,
  activeTab,
  onOnlineOrderStatusSynced,
  onShowToast,
}: UseRealtimeNotificationsParams): UseRealtimeNotificationsResult {
  const userKey = currentUser?.id || currentUser?.email || '';

  const subscriptions = useMemo(
    () => getNotificationSubscriptions(currentUser, roleList),
    [currentUser, roleList]
  );

  const [prefs, setPrefs] = useState<NotificationPreferences>(() => loadNotificationPrefs());
  const [rawRows, setRawRows] = useState<SupabaseNotificationRow[]>([]);
  const [userState, setUserState] = useState<SupabaseNotificationUserState | null>(null);
  const [browserPermission, setBrowserPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getBrowserNotificationPermission());
  const [isChecking, setIsChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [schemaMissing, setSchemaMissing] = useState(false);

  // Web Push (background / lock-screen) state
  const webPushSupported = useMemo(() => isWebPushSupported(), []);
  const webPushNeedsIOSHomeScreen = useMemo(
    () => isIOSDevice() && !isStandalonePWA(),
    []
  );
  const [webPushConfigured, setWebPushConfigured] = useState(false);
  const [webPushSubscribed, setWebPushSubscribed] = useState(false);
  const [webPushBusy, setWebPushBusy] = useState(false);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const inFlightRef = useRef(false);
  const activeUserKeyRef = useRef(userKey);
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const roleListRef = useRef(roleList);
  roleListRef.current = roleList;
  const subscriptionsRef = useRef(subscriptions);
  subscriptionsRef.current = subscriptions;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const userStateRef = useRef(userState);
  userStateRef.current = userState;
  const webPushSubscribedRef = useRef(webPushSubscribed);
  webPushSubscribedRef.current = webPushSubscribed;
  const onOnlineOrderStatusSyncedRef = useRef(onOnlineOrderStatusSynced);
  onOnlineOrderStatusSyncedRef.current = onOnlineOrderStatusSynced;
  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  // Reset state when user changes or logs out
  useEffect(() => {
    activeUserKeyRef.current = userKey;
    if (!userKey) {
      setRawRows([]);
      setUserState(null);
      setLastCheckedAt(null);
      setSchemaMissing(false);
      return;
    }
    setBrowserPermission(getBrowserNotificationPermission());
  }, [userKey]);

  // Check Web Push server readiness & sync existing device subscription metadata on login
  useEffect(() => {
    if (!isLoggedIn || !currentUser || !subscriptions.hasAny) return;
    let active = true;

    void fetchWebPushServerConfig().then((cfg) => {
      if (active) setWebPushConfigured(cfg.configured);
    });

    if (webPushSupported) {
      void getActivePushSubscription().then((sub) => {
        if (!active) return;
        const hasSub = Boolean(sub);
        setWebPushSubscribed(hasSub);
        if (hasSub) {
          const roleId = computeEffectiveAccess(currentUser, roleList).roleDef.id;
          void syncExistingPushSubscriptionMetadata({
            userId: currentUser.id,
            userName: currentUser.name,
            roleId,
            subscriptions,
          });
        }
      });
    }

    return () => {
      active = false;
    };
  }, [isLoggedIn, currentUser, roleList, subscriptions, webPushSupported]);

  const lastLoadSuccessTsRef = useRef<number>(0);

  const loadFromSupabase = useCallback(async (force = false) => {
    const currentKey = activeUserKeyRef.current;
    if (!isLoggedIn || !currentKey || !subscriptionsRef.current.hasAny) return;
    if (!isSupabaseConfigured) return;
    if (inFlightRef.current) return;
    if (!force && lastLoadSuccessTsRef.current > 0 && Date.now() - lastLoadSuccessTsRef.current < 60_000) {
      return;
    }

    inFlightRef.current = true;
    setIsChecking(true);
    try {
      const [rows, state] = await Promise.all([
        fetchRecentNotifications(FETCH_LIMIT),
        fetchNotificationUserState(currentKey),
      ]);

      if (activeUserKeyRef.current !== currentKey) return;

      lastLoadSuccessTsRef.current = Date.now();
      setSchemaMissing(false);
      setUserState(state);
      userStateRef.current = state;
      setRawRows(rows);
      setLastCheckedAt(Date.now());
    } catch (err) {
      if (isSupabaseMissingTableError(err)) {
        setSchemaMissing(true);
      } else {
        console.warn('[Notifications] fetch failed:', err);
      }
    } finally {
      inFlightRef.current = false;
      setIsChecking(false);
    }
  }, [isLoggedIn]);

  // Initial load on login / user change
  useEffect(() => {
    if (!isLoggedIn || !userKey || !subscriptions.hasAny || !isSupabaseConfigured) return;
    lastLoadSuccessTsRef.current = 0;
    void loadFromSupabase(true);
  }, [isLoggedIn, userKey, subscriptions.hasAny, loadFromSupabase]);

  // Supabase Realtime subscription for instant push + cross-device read-state sync
  useEffect(() => {
    if (
      !isLoggedIn ||
      !userKey ||
      !subscriptions.hasAny ||
      !isSupabaseConfigured ||
      !prefs.autoSyncEnabled
    ) {
      if (channelRef.current) {
        const sb = getSupabaseClient();
        if (sb) void sb.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase.channel(`app_notifications_user:${userKey}`);

    channel
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'app_notifications',
        },
        (payload) => {
          const row = payload.new as SupabaseNotificationRow;
          if (!row?.id) return;

          const user = currentUserRef.current;
          if (
            !canUserReceiveSupabaseNotification(
              row,
              user,
              roleListRef.current,
              subscriptionsRef.current
            )
          ) {
            return;
          }

          if (isRowClearedByUser(row, userStateRef.current)) {
            return;
          }

          let isNewEntry = false;
          setRawRows((prev) => {
            if (prev.some((r) => r.id === row.id || r.event_key === row.event_key)) {
              return prev;
            }
            isNewEntry = true;
            return [row, ...prev].slice(0, FETCH_LIMIT);
          });

          setLastCheckedAt(Date.now());

          // Sync live online delivery status back to open sales orders state if applicable
          if (
            (row.event_type === 'online_pod_completed' || row.event_type === 'online_pod_issue') &&
            row.metadata &&
            typeof row.metadata.orderNumber === 'string' &&
            typeof row.metadata.onlineStatus === 'string' &&
            onOnlineOrderStatusSyncedRef.current
          ) {
            onOnlineOrderStatusSyncedRef.current(
              row.metadata.orderNumber,
              mapOnlineStatusToSalesStatus(row.metadata.onlineStatus as any)
            );
          }

          // Skip alert sound/toast if already deduplicated or if chatting right inside chat_lounge
          if (!isNewEntry) return;
          if (row.event_type === 'chat_message' && activeTabRef.current === 'chat_lounge') {
            return;
          }

          const activePrefs = prefsRef.current;

          if (activePrefs.soundEnabled) {
            playNotificationChime(row.severity === 'warning' ? 'alert' : 'success');
          }

          if (onShowToastRef.current) {
            const toastType =
              row.event_type === 'online_pod_issue'
                ? 'error'
                : row.severity === 'success'
                ? 'success'
                : 'info';
            onShowToastRef.current(toastType, row.title, row.subtitle);
          }

          // Avoid duplicate OS notification if background Web Push is already subscribed on this device
          if (
            !webPushSubscribedRef.current &&
            activePrefs.browserNotifEnabled &&
            getBrowserNotificationPermission() === 'granted'
          ) {
            fireBrowserDesktopNotification(row.title, row.subtitle, row.id);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'app_notification_user_state',
          filter: `user_id=eq.${userKey}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const nextState = payload.new as SupabaseNotificationUserState;
            if (nextState?.user_id === userKey) {
              const normalized: SupabaseNotificationUserState = {
                user_id: nextState.user_id,
                read_ids: Array.isArray(nextState.read_ids) ? nextState.read_ids.map(String) : [],
                read_all_before: nextState.read_all_before || null,
                cleared_before: nextState.cleared_before || null,
                updated_at: nextState.updated_at || null,
              };
              setUserState(normalized);
              userStateRef.current = normalized;
            }
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void loadFromSupabase();
        }
      });

    channelRef.current = channel;

    return () => {
      void supabase.removeChannel(channel);
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
    };
  }, [isLoggedIn, userKey, subscriptions.hasAny, prefs.autoSyncEnabled, loadFromSupabase]);

  // Derived filtered + read-mapped feed
  const items = useMemo<AppNotificationItem[]>(() => {
    if (!currentUser || !subscriptions.hasAny) return [];
    const result: AppNotificationItem[] = [];
    for (const row of rawRows) {
      if (isRowClearedByUser(row, userState)) continue;
      if (!canUserReceiveSupabaseNotification(row, currentUser, roleList, subscriptions)) continue;
      result.push(mapSupabaseRowToNotificationItem(row, userState));
      if (result.length >= MAX_FEED_ITEMS) break;
    }
    return result;
  }, [rawRows, userState, currentUser, roleList, subscriptions]);

  const checkNow = useCallback(async () => {
    await loadFromSupabase(true);
  }, [loadFromSupabase]);

  const persistUserState = useCallback((nextState: SupabaseNotificationUserState) => {
    setUserState(nextState);
    userStateRef.current = nextState;
    if (isSupabaseConfigured) {
      void upsertNotificationUserState(nextState);
    }
  }, []);

  const markAsRead = useCallback(
    (id: string) => {
      const uid = activeUserKeyRef.current;
      if (!uid || !id) return;
      const cur = userStateRef.current || {
        user_id: uid,
        read_ids: [],
        read_all_before: null,
        cleared_before: null,
      };
      if (cur.read_ids.includes(id)) return;
      persistUserState({
        ...cur,
        user_id: uid,
        read_ids: [...cur.read_ids, id].slice(-120),
      });
    },
    [persistUserState]
  );

  const markAllAsRead = useCallback(() => {
    const uid = activeUserKeyRef.current;
    if (!uid) return;
    const cur = userStateRef.current || {
      user_id: uid,
      read_ids: [],
      read_all_before: null,
      cleared_before: null,
    };
    const latestTs = rawRows[0]?.created_at || new Date().toISOString();
    const nowIso = new Date().toISOString();
    const effectiveTs = Date.parse(latestTs) > Date.parse(nowIso) ? latestTs : nowIso;
    persistUserState({
      ...cur,
      user_id: uid,
      read_all_before: effectiveTs,
      read_ids: [],
    });
  }, [persistUserState, rawRows]);

  const clearAll = useCallback(() => {
    const uid = activeUserKeyRef.current;
    if (!uid) return;
    const latestTs = rawRows[0]?.created_at || new Date().toISOString();
    const nowIso = new Date().toISOString();
    const effectiveTs = Date.parse(latestTs) > Date.parse(nowIso) ? latestTs : nowIso;
    persistUserState({
      user_id: uid,
      read_ids: [],
      read_all_before: effectiveTs,
      cleared_before: effectiveTs,
    });
  }, [persistUserState, rawRows]);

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
      'ระบบจะแจ้งเตือนทันทีเมื่อมีรายการใหม่เข้ามาแม้สลับแท็บอยู่'
    );
  }, []);

  const toggleWebPush = useCallback(async () => {
    const user = currentUserRef.current;
    if (!user || webPushBusy) return;

    setWebPushBusy(true);
    try {
      if (webPushSubscribedRef.current) {
        await unsubscribeCurrentDeviceFromWebPush();
        setWebPushSubscribed(false);
        onShowToastRef.current?.(
          'info',
          'ปิด Web Push บนเครื่องนี้แล้ว',
          'เครื่องนี้จะไม่รับแจ้งเตือนตอนปิดหน้าเว็บ (แต่ยังรับในแอปตามปกติ)'
        );
        return;
      }

      const roleId = computeEffectiveAccess(user, roleListRef.current).roleDef.id;
      const result = await subscribeCurrentDeviceToWebPush({
        userId: user.id,
        userName: user.name,
        roleId,
        subscriptions: subscriptionsRef.current,
      });

      setBrowserPermission(getBrowserNotificationPermission());

      if (result.ok) {
        setWebPushConfigured(true);
        setWebPushSubscribed(true);
        onShowToastRef.current?.(
          'success',
          'เปิด Web Push สำเร็จแล้ว',
          'เครื่องนี้จะได้รับแจ้งเตือนงานสำคัญและ @แท็กแชท แม้ปิดหน้าเว็บหรือล็อกจอมือถือ'
        );
      } else {
        if (result.schemaMissing) {
          setSchemaMissing(true);
        }
        onShowToastRef.current?.(
          'info',
          result.needsIOSHomeScreen
            ? 'ต้องเพิ่มแอปลงหน้าจอโฮม iPhone ก่อน'
            : 'ยังไม่สามารถเปิด Web Push ได้',
          result.error || 'กรุณาลองใหม่อีกครั้ง'
        );
      }
    } finally {
      setWebPushBusy(false);
    }
  }, [webPushBusy]);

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
    schemaMissing,
    isSupabaseConfigured,
    webPushSupported,
    webPushConfigured,
    webPushSubscribed,
    webPushBusy,
    webPushNeedsIOSHomeScreen,
    checkNow,
    markAsRead,
    markAllAsRead,
    clearAll,
    toggleSound,
    toggleAutoSync,
    toggleBrowserNotif,
    toggleWebPush,
  };
}
