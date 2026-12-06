import {
  OnlineDeliveryPodRecord,
  Order,
  RoleDefinition,
  StaffUser,
  StoreCheckIn,
} from '../types';
import {
  computeEffectiveAccess,
  getDataScope,
  hasAnyPermission,
  hasPermission,
} from '../services/permissions';

export type RealtimeNotificationEventType =
  | 'sales_order_completed'
  | 'online_pod_completed'
  | 'online_pod_issue'
  | 'new_checkin';

export interface AppNotificationItem {
  id: string;
  type: RealtimeNotificationEventType;
  severity: 'success' | 'warning' | 'info';
  categoryLabel: string;
  title: string;
  subtitle: string;
  actorName: string;
  timestamp: string;
  timeDisplay?: string;
  targetTab: 'orders' | 'online_delivery' | 'checkin';
  referenceId?: string;
  read: boolean;
}

export interface NotificationSubscriptions {
  watchDeliveries: boolean;
  watchCheckIns: boolean;
  hasAny: boolean;
}

export interface NotificationPreferences {
  soundEnabled: boolean;
  browserNotifEnabled: boolean;
  autoSyncEnabled: boolean;
}

const PREFS_STORAGE_KEY = 'iora_notif_prefs_v1';
const FEED_STORAGE_PREFIX = 'iora_notif_feed_v1::';
const SEEN_STORAGE_PREFIX = 'iora_notif_seen_v1::';
const MAX_FEED_ITEMS = 60;
const MAX_SEEN_KEYS = 800;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  soundEnabled: true,
  browserNotifEnabled: false,
  autoSyncEnabled: true,
};

/**
 * 3B + 3C Role-based notification subscriptions:
 * - Deliveries (sales completed + online POD completed + online POD deferred/cancelled):
 *   Admin, Manager, Delivery team, Online Admin (or users with logistics:edit / online_delivery:check / driver_jobs:view_all)
 * - Store Check-ins:
 *   Admin, Manager, or Sales Managers with checkin:view + sales scope = 'all'
 */
export function getNotificationSubscriptions(
  user: StaffUser | null | undefined,
  roleList: RoleDefinition[]
): NotificationSubscriptions {
  if (!user) {
    return { watchDeliveries: false, watchCheckIns: false, hasAny: false };
  }

  const access = computeEffectiveAccess(user, roleList);
  const roleId = access.roleDef.id;
  const isExecutive = roleId === 'admin' || roleId === 'manager' || roleId === 'supervisor';

  const watchDeliveries =
    isExecutive ||
    roleId === 'delivery' ||
    roleId === 'online_admin' ||
    hasAnyPermission(
      user,
      ['logistics:edit', 'online_delivery:check', 'driver_jobs:view_all', 'users:manage'],
      roleList
    );

  const watchCheckIns =
    isExecutive ||
    (hasPermission(user, 'checkin:view', roleList) &&
      getDataScope(user, 'sales', roleList) === 'all');

  return {
    watchDeliveries,
    watchCheckIns,
    hasAny: watchDeliveries || watchCheckIns,
  };
}

export function loadNotificationPrefs(): NotificationPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw);
    return {
      soundEnabled: parsed?.soundEnabled !== false,
      browserNotifEnabled: Boolean(parsed?.browserNotifEnabled),
      autoSyncEnabled: parsed?.autoSyncEnabled !== false,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStoredNotificationFeed(userKey: string): AppNotificationItem[] {
  if (!userKey) return [];
  try {
    const raw = localStorage.getItem(`${FEED_STORAGE_PREFIX}${userKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_FEED_ITEMS) : [];
  } catch {
    return [];
  }
}

export function saveStoredNotificationFeed(
  userKey: string,
  items: AppNotificationItem[]
): void {
  if (!userKey) return;
  try {
    localStorage.setItem(
      `${FEED_STORAGE_PREFIX}${userKey}`,
      JSON.stringify(items.slice(0, MAX_FEED_ITEMS))
    );
  } catch {
    // ignore storage errors
  }
}

export function loadSeenNotificationKeys(userKey: string): Set<string> {
  if (!userKey) return new Set();
  try {
    const raw = localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userKey}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function saveSeenNotificationKeys(userKey: string, keys: Set<string>): void {
  if (!userKey) return;
  try {
    const list = Array.from(keys);
    const trimmed = list.length > MAX_SEEN_KEYS ? list.slice(list.length - MAX_SEEN_KEYS) : list;
    localStorage.setItem(`${SEEN_STORAGE_PREFIX}${userKey}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

export function buildSalesOrderCompletedKey(order: Order): string {
  const core = String(order.orderNumber || order.id || '').trim().toUpperCase();
  return `sales_completed::${core}`;
}

export function buildOnlinePodEventKey(pod: OnlineDeliveryPodRecord): string {
  const core = String(pod.id || pod.orderNumber || '').trim().toUpperCase();
  const st = String(pod.status || '').trim().toLowerCase();
  const stamp = String(pod.deliveredAt || pod.updatedAt || pod.planDate || '').trim();
  return `online_pod::${core}::${st}::${stamp}`;
}

export function buildCheckInEventKey(ci: StoreCheckIn): string {
  const idPart = String(ci.id || '').trim();
  if (idPart) return `checkin::${idPart}`;
  return `checkin::${String(ci.createdAt || ci.timestampStr || '')}::${String(
    ci.salespersonName || ''
  )}::${String(ci.storeName || ci.customerName || '')}`;
}

function formatShortTimeThai(isoOrRaw?: string): string {
  if (!isoOrRaw) {
    return new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }
  const parsed = new Date(isoOrRaw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }
  const timeMatch = String(isoOrRaw).match(/\b(\d{1,2}:\d{2})/);
  return timeMatch ? timeMatch[1] : String(isoOrRaw).slice(0, 16);
}

export function createSalesOrderCompletedNotification(order: Order): AppNotificationItem {
  const driverLabel = order.deliveryDriverName || order.salespersonName || 'ทีมจัดส่ง';
  const netStr =
    typeof order.netAmount === 'number' && order.netAmount > 0
      ? ` · ฿${order.netAmount.toLocaleString()}`
      : '';
  const ts = order.deliveredAt || order.updatedAt || new Date().toISOString();

  return {
    id: buildSalesOrderCompletedKey(order),
    type: 'sales_order_completed',
    severity: 'success',
    categoryLabel: 'จัดส่งสำเร็จ (งานขาย)',
    title: `จัดส่งสำเร็จ · ${order.customerName || order.orderNumber}`,
    subtitle: `เลขที่ ${order.orderNumber || order.id}${netStr}${
      order.deliveryVehicle ? ` · รถ ${order.deliveryVehicle}` : ''
    }`,
    actorName: driverLabel,
    timestamp: ts,
    timeDisplay: formatShortTimeThai(ts),
    targetTab: 'orders',
    referenceId: order.id || order.orderNumber,
    read: false,
  };
}

export function createOnlinePodNotification(pod: OnlineDeliveryPodRecord): AppNotificationItem {
  const isCompleted = pod.status === 'completed';
  const isCancelled = pod.status === 'cancelled';
  const statusText = pod.statusLabel || (isCompleted ? 'จัดส่งสำเร็จ' : isCancelled ? 'ยกเลิก/ตีกลับ' : 'เลื่อนส่ง');
  const ts = pod.deliveredAt || pod.updatedAt || new Date().toISOString();
  const timeDisp = pod.deliveredTimeDisplay
    ? pod.deliveredTimeDisplay.slice(0, 5)
    : formatShortTimeThai(ts);

  const noteSnippet = pod.driverNote ? ` · ${pod.driverNote}` : '';
  const packSnippet = pod.totalPacks > 0 ? ` (${pod.totalPacks} แพค)` : '';

  return {
    id: buildOnlinePodEventKey(pod),
    type: isCompleted ? 'online_pod_completed' : 'online_pod_issue',
    severity: isCompleted ? 'success' : 'warning',
    categoryLabel: isCompleted ? 'จัดส่งสำเร็จ (ออนไลน์)' : `${statusText} (ออนไลน์)`,
    title: `${statusText} · ${pod.recipientName || pod.orderNumber}`,
    subtitle: `${pod.orderNumber}${packSnippet}${noteSnippet}`,
    actorName: pod.driverName || pod.vehiclePlate || 'คนขับออนไลน์',
    timestamp: ts,
    timeDisplay: timeDisp,
    targetTab: 'online_delivery',
    referenceId: pod.orderNumber,
    read: false,
  };
}

export function createCheckInNotification(ci: StoreCheckIn): AppNotificationItem {
  const store = ci.storeName || ci.customerName || 'ร้านค้า';
  const ts = ci.createdAt || new Date().toISOString();
  const routeNote = ci.isOffRoute
    ? ' · เช็คอินไม่ตรงสาย'
    : ci.routeName
    ? ` · สาย ${ci.routeName}`
    : '';
  const noteSnippet = ci.notes ? ` · ${ci.notes}` : '';

  return {
    id: buildCheckInEventKey(ci),
    type: 'new_checkin',
    severity: ci.isOffRoute ? 'warning' : 'info',
    categoryLabel: ci.isOffRoute ? 'เช็คอินใหม่ (ไม่ตรงสาย)' : 'เช็คอินร้านค้าใหม่',
    title: `เช็คอินใหม่ · ${store}`,
    subtitle: `โดย ${ci.salespersonName || 'พนักงานขาย'}${routeNote}${noteSnippet}`,
    actorName: ci.salespersonName || 'พนักงานขาย',
    timestamp: ts,
    timeDisplay: formatShortTimeThai(ci.timestampStr || ts),
    targetTab: 'checkin',
    referenceId: ci.id,
    read: false,
  };
}

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function fireBrowserDesktopNotification(
  title: string,
  body: string,
  tag?: string
): void {
  if (!isBrowserNotificationSupported()) return;
  if (window.Notification.permission !== 'granted') return;
  try {
    const n = new window.Notification(title, {
      body,
      tag: tag || `iora-${Date.now()}`,
      silent: false,
    });
    n.onclick = () => {
      try {
        window.focus();
        n.close();
      } catch {
        // ignore focus errors in iframe
      }
    };
  } catch {
    // Some embedded mobile webviews disallow `new Notification(...)` directly
  }
}
