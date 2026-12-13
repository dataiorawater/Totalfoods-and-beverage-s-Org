import {
  OnlineDeliveryPodRecord,
  Order,
  RoleDefinition,
  StaffUser,
  StoreCheckIn,
} from '../types';
import {
  canAccessTab,
  computeEffectiveAccess,
  getDataScope,
  hasAnyPermission,
  hasPermission,
  isOwnerInUserScope,
} from '../services/permissions';
import type {
  PublishNotificationInput,
  SupabaseNotificationRow,
  SupabaseNotificationUserState,
} from '../services/notificationService';

export type RealtimeNotificationEventType =
  | 'new_order'
  | 'sales_order_completed'
  | 'online_pod_completed'
  | 'online_pod_issue'
  | 'new_checkin'
  | 'tax_invoice_request'
  | 'transfer_slip_uploaded'
  | 'chat_message';

export type RealtimeNotificationTargetTab =
  | 'orders'
  | 'online_delivery'
  | 'checkin'
  | 'sales_billing'
  | 'hired_transfer_slips'
  | 'chat_lounge';

export type NotificationFilterCategory =
  | 'all'
  | 'orders'
  | 'delivery'
  | 'checkin'
  | 'docs'
  | 'chat';

export interface AppNotificationItem {
  id: string;
  eventKey?: string;
  type: RealtimeNotificationEventType;
  severity: 'success' | 'warning' | 'info';
  categoryLabel: string;
  title: string;
  subtitle: string;
  actorId?: string;
  actorName: string;
  timestamp: string;
  timeDisplay?: string;
  targetTab: RealtimeNotificationTargetTab;
  referenceId?: string;
  metadata?: Record<string, unknown>;
  read: boolean;
}

export interface NotificationSubscriptions {
  watchOrders: boolean;
  watchDeliveries: boolean;
  watchCheckIns: boolean;
  watchTaxInvoices: boolean;
  watchTransferSlips: boolean;
  watchChat: boolean;
  hasAny: boolean;
}

export interface NotificationPreferences {
  soundEnabled: boolean;
  browserNotifEnabled: boolean;
  autoSyncEnabled: boolean;
}

const PREFS_STORAGE_KEY = 'iora_notif_prefs_v1';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  soundEnabled: true,
  browserNotifEnabled: false,
  autoSyncEnabled: true,
};

/**
 * Role- & permission-based notification subscriptions for Supabase Realtime notifications.
 */
export function getNotificationSubscriptions(
  user: StaffUser | null | undefined,
  roleList: RoleDefinition[]
): NotificationSubscriptions {
  if (!user) {
    return {
      watchOrders: false,
      watchDeliveries: false,
      watchCheckIns: false,
      watchTaxInvoices: false,
      watchTransferSlips: false,
      watchChat: false,
      hasAny: false,
    };
  }

  const access = computeEffectiveAccess(user, roleList);
  const roleId = access.roleDef.id;
  const isExecutive = roleId === 'admin' || roleId === 'manager' || roleId === 'supervisor';

  const watchOrders =
    isExecutive ||
    roleId === 'online_admin' ||
    canAccessTab(user, 'sales_billing', roleList) ||
    hasAnyPermission(user, ['orders:view', 'logistics:edit', 'users:manage'], roleList);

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
      getDataScope(user, 'sales', roleList) !== 'own');

  const watchTaxInvoices =
    isExecutive ||
    roleId === 'online_admin' ||
    canAccessTab(user, 'sales_billing', roleList) ||
    hasAnyPermission(user, ['orders:view', 'online_delivery:view', 'logistics:edit'], roleList);

  const watchTransferSlips =
    isExecutive || hasPermission(user, 'hired_transfer_slips:view', roleList);

  const watchChat = hasPermission(user, 'chat_lounge:view', roleList);

  return {
    watchOrders,
    watchDeliveries,
    watchCheckIns,
    watchTaxInvoices,
    watchTransferSlips,
    watchChat,
    hasAny:
      watchOrders ||
      watchDeliveries ||
      watchCheckIns ||
      watchTaxInvoices ||
      watchTransferSlips ||
      watchChat,
  };
}

export function getNotificationCategoryForType(
  type: RealtimeNotificationEventType
): Exclude<NotificationFilterCategory, 'all'> {
  switch (type) {
    case 'new_order':
      return 'orders';
    case 'sales_order_completed':
    case 'online_pod_completed':
    case 'online_pod_issue':
      return 'delivery';
    case 'new_checkin':
      return 'checkin';
    case 'tax_invoice_request':
    case 'transfer_slip_uploaded':
      return 'docs';
    case 'chat_message':
      return 'chat';
  }
}

/**
 * Determine whether the currently logged-in user should receive a given Supabase notification row.
 */
export function canUserReceiveSupabaseNotification(
  row: SupabaseNotificationRow,
  user: StaffUser | null | undefined,
  roleList: RoleDefinition[],
  subscriptions: NotificationSubscriptions
): boolean {
  if (!user || !subscriptions.hasAny) return false;

  // Never notify the actor about their own action
  if (row.actor_id && user.id && row.actor_id === user.id) {
    return false;
  }

  // Direct Messages (1-on-1 DMs) are routed exclusively to the floating Messenger Chat Heads dock
  if (
    row.event_type === 'chat_message' &&
    (String(row.event_key || '').startsWith('chat_dm::') ||
      Boolean(row.metadata && (row.metadata as Record<string, unknown>).isDirectMessage))
  ) {
    return false;
  }

  // Targeted notifications (e.g. @mention in chat)
  if (Array.isArray(row.target_user_ids) && row.target_user_ids.length > 0) {
    if (!row.target_user_ids.includes(user.id)) return false;
    if (row.event_type === 'chat_message') return subscriptions.watchChat;
    return true;
  }

  const access = computeEffectiveAccess(user, roleList);
  const roleId = access.roleDef.id;
  const isExecutive = roleId === 'admin' || roleId === 'manager' || roleId === 'supervisor';

  switch (row.event_type) {
    case 'new_order': {
      if (!subscriptions.watchOrders) return false;
      const seesAllOrders =
        isExecutive ||
        roleId === 'online_admin' ||
        roleId === 'delivery' ||
        canAccessTab(user, 'sales_billing', roleList) ||
        hasAnyPermission(user, ['logistics:edit', 'users:manage'], roleList);
      if (seesAllOrders) return true;
      if (row.scope_owner_id || row.scope_owner_name) {
        return isOwnerInUserScope(
          user,
          'sales',
          {
            id: row.scope_owner_id || undefined,
            name: row.scope_owner_name || undefined,
          },
          undefined,
          roleList
        );
      }
      return getDataScope(user, 'sales', roleList) === 'all';
    }

    case 'sales_order_completed':
    case 'online_pod_completed':
    case 'online_pod_issue':
      return subscriptions.watchDeliveries;

    case 'new_checkin': {
      if (!subscriptions.watchCheckIns) return false;
      if (isExecutive) return true;
      if (row.scope_owner_id || row.scope_owner_name) {
        return isOwnerInUserScope(
          user,
          'sales',
          {
            id: row.scope_owner_id || undefined,
            name: row.scope_owner_name || undefined,
          },
          undefined,
          roleList
        );
      }
      return true;
    }

    case 'tax_invoice_request':
      return subscriptions.watchTaxInvoices;

    case 'transfer_slip_uploaded':
      return subscriptions.watchTransferSlips;

    case 'chat_message':
      return subscriptions.watchChat;

    default:
      return false;
  }
}

export function formatShortTimeThai(isoOrRaw?: string): string {
  if (!isoOrRaw) {
    return new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  }
  const parsed = new Date(isoOrRaw);
  if (!Number.isNaN(parsed.getTime())) {
    const now = new Date();
    const isSameDay =
      parsed.getFullYear() === now.getFullYear() &&
      parsed.getMonth() === now.getMonth() &&
      parsed.getDate() === now.getDate();
    if (isSameDay) {
      return parsed.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    }
    return parsed.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const timeMatch = String(isoOrRaw).match(/\b(\d{1,2}:\d{2})/);
  return timeMatch ? timeMatch[1] : String(isoOrRaw).slice(0, 16);
}

export function mapSupabaseRowToNotificationItem(
  row: SupabaseNotificationRow,
  userState: SupabaseNotificationUserState | null
): AppNotificationItem {
  const createdMs = Date.parse(row.created_at) || 0;
  const readAllBeforeMs = userState?.read_all_before ? Date.parse(userState.read_all_before) || 0 : 0;
  const readIds = userState?.read_ids || [];
  const isRead =
    readIds.includes(row.id) || (readAllBeforeMs > 0 && createdMs > 0 && createdMs <= readAllBeforeMs);

  return {
    id: row.id,
    eventKey: row.event_key,
    type: row.event_type,
    severity: row.severity,
    categoryLabel: row.category_label,
    title: row.title,
    subtitle: row.subtitle,
    actorId: row.actor_id || undefined,
    actorName: row.actor_name,
    timestamp: row.created_at,
    timeDisplay: formatShortTimeThai(row.created_at),
    targetTab: row.target_tab,
    referenceId: row.reference_id || undefined,
    metadata: row.metadata || undefined,
    read: isRead,
  };
}

export function isRowClearedByUser(
  row: SupabaseNotificationRow,
  userState: SupabaseNotificationUserState | null
): boolean {
  if (!userState?.cleared_before) return false;
  const clearedMs = Date.parse(userState.cleared_before) || 0;
  const createdMs = Date.parse(row.created_at) || 0;
  return clearedMs > 0 && createdMs > 0 && createdMs <= clearedMs;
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

// ============================================================================
// Payload Builders for Publishing Events to Supabase
// ============================================================================

export function buildNewOrderNotificationPayload(
  order: Order,
  actor?: { id?: string; name?: string } | null
): PublishNotificationInput {
  const core = String(order.orderNumber || order.id || '').trim().toUpperCase();
  const netStr =
    typeof order.netAmount === 'number' && order.netAmount > 0
      ? ` · ฿${order.netAmount.toLocaleString()}`
      : '';
  const taxTag = order.requireTaxInvoice ? ' · ขอใบกำกับภาษี' : '';
  const itemsCount = Array.isArray(order.items) ? order.items.length : 0;

  return {
    eventKey: `new_order::${core}`,
    type: 'new_order',
    severity: 'info',
    categoryLabel: 'ออเดอร์ใหม่',
    title: `ออเดอร์ใหม่ · ${order.customerName || order.orderNumber}`,
    subtitle: `เลขที่ ${order.orderNumber || order.id}${
      itemsCount > 0 ? ` (${itemsCount} รายการ)` : ''
    }${netStr}${taxTag}`,
    actorId: actor?.id || order.salespersonId || null,
    actorName: actor?.name || order.salespersonName || 'พนักงานขาย',
    targetTab: 'orders',
    referenceId: order.orderNumber || order.id,
    scopeOwnerId: order.salespersonId || actor?.id || null,
    scopeOwnerName: order.salespersonName || actor?.name || null,
    metadata: {
      orderNumber: order.orderNumber,
      requireTaxInvoice: Boolean(order.requireTaxInvoice),
    },
  };
}

export function buildSalesOrderCompletedNotificationPayload(
  order: Order,
  actor?: { id?: string; name?: string } | null
): PublishNotificationInput {
  const core = String(order.orderNumber || order.id || '').trim().toUpperCase();
  const driverLabel =
    actor?.name || order.deliveryDriverName || order.salespersonName || 'ทีมจัดส่ง';
  const netStr =
    typeof order.netAmount === 'number' && order.netAmount > 0
      ? ` · ฿${order.netAmount.toLocaleString()}`
      : '';

  return {
    eventKey: `sales_completed::${core}`,
    type: 'sales_order_completed',
    severity: 'success',
    categoryLabel: 'จัดส่งสำเร็จ (งานขาย)',
    title: `จัดส่งสำเร็จ · ${order.customerName || order.orderNumber}`,
    subtitle: `เลขที่ ${order.orderNumber || order.id}${netStr}${
      order.deliveryVehicle ? ` · รถ ${order.deliveryVehicle}` : ''
    }`,
    actorId: actor?.id || null,
    actorName: driverLabel,
    targetTab: 'orders',
    referenceId: order.orderNumber || order.id,
    scopeOwnerId: order.salespersonId || null,
    scopeOwnerName: order.salespersonName || null,
    metadata: {
      orderNumber: order.orderNumber,
      onlineStatus: 'completed',
    },
  };
}

export function buildOnlinePodNotificationPayload(
  pod: Partial<OnlineDeliveryPodRecord> & {
    orderNumber: string;
    status: OnlineDeliveryPodRecord['status'];
  },
  actor?: { id?: string; name?: string } | null
): PublishNotificationInput {
  const isCompleted = pod.status === 'completed';
  const isCancelled = pod.status === 'cancelled';
  const statusText =
    pod.statusLabel || (isCompleted ? 'จัดส่งสำเร็จ' : isCancelled ? 'ยกเลิก/ตีกลับ' : 'เลื่อนส่ง');
  const core = String(pod.id || pod.orderNumber || '').trim().toUpperCase();
  const st = String(pod.status || '').trim().toLowerCase();
  const stamp = String(pod.deliveredAt || pod.updatedAt || Date.now()).trim();
  const noteSnippet = pod.driverNote ? ` · ${pod.driverNote}` : '';
  const packSnippet = (pod.totalPacks ?? 0) > 0 ? ` (${pod.totalPacks} แพค)` : '';

  return {
    eventKey: `online_pod::${core}::${st}::${stamp}`,
    type: isCompleted ? 'online_pod_completed' : 'online_pod_issue',
    severity: isCompleted ? 'success' : 'warning',
    categoryLabel: isCompleted ? 'จัดส่งสำเร็จ (ออนไลน์)' : `${statusText} (ออนไลน์)`,
    title: `${statusText} · ${pod.recipientName || pod.orderNumber}`,
    subtitle: `${pod.orderNumber}${packSnippet}${noteSnippet}`,
    actorId: actor?.id || null,
    actorName: actor?.name || pod.driverName || pod.vehiclePlate || 'คนขับออนไลน์',
    targetTab: 'online_delivery',
    referenceId: pod.orderNumber,
    metadata: {
      orderNumber: pod.orderNumber,
      onlineStatus: pod.status,
    },
  };
}

export function buildBulkDeferNotificationPayload(params: {
  count: number;
  reason: string;
  planDate: string;
  driverName: string;
  actorId?: string | null;
}): PublishNotificationInput {
  return {
    eventKey: `online_pod_bulk_defer::${params.planDate}::${params.driverName}::${Date.now()}`,
    type: 'online_pod_issue',
    severity: 'warning',
    categoryLabel: 'เลื่อนส่งหลายรายการ (ออนไลน์)',
    title: `เลื่อนส่ง ${params.count} จุด · ${params.driverName || 'คนขับออนไลน์'}`,
    subtitle: `เหตุผล: ${params.reason || 'เลื่อนส่ง'} (แผนวันที่ ${params.planDate})`,
    actorId: params.actorId || null,
    actorName: params.driverName || 'คนขับออนไลน์',
    targetTab: 'online_delivery',
    referenceId: params.planDate,
    metadata: {
      bulkCount: params.count,
      onlineStatus: 'deferred',
    },
  };
}

export function buildCheckInNotificationPayload(
  ci: StoreCheckIn,
  actor?: { id?: string; name?: string } | null
): PublishNotificationInput {
  const store = ci.storeName || ci.customerName || 'ร้านค้า';
  const idPart = String(ci.id || '').trim() || `${Date.now()}-${store}`;
  const routeNote = ci.isOffRoute
    ? ' · เช็คอินไม่ตรงสาย'
    : ci.routeName
    ? ` · สาย ${ci.routeName}`
    : '';
  const noteSnippet = ci.notes ? ` · ${ci.notes}` : '';

  return {
    eventKey: `checkin::${idPart}`,
    type: 'new_checkin',
    severity: ci.isOffRoute ? 'warning' : 'info',
    categoryLabel: ci.isOffRoute ? 'เช็คอินใหม่ (ไม่ตรงสาย)' : 'เช็คอินร้านค้าใหม่',
    title: `เช็คอินใหม่ · ${store}`,
    subtitle: `โดย ${ci.salespersonName || actor?.name || 'พนักงานขาย'}${routeNote}${noteSnippet}`,
    actorId: actor?.id || ci.salespersonId || null,
    actorName: ci.salespersonName || actor?.name || 'พนักงานขาย',
    targetTab: 'checkin',
    referenceId: ci.id,
    scopeOwnerId: ci.salespersonId || actor?.id || null,
    scopeOwnerName: ci.salespersonName || actor?.name || null,
    metadata: {
      isOffRoute: Boolean(ci.isOffRoute),
    },
  };
}

export function buildOrderTaxInvoiceNotificationPayload(
  order: Order,
  actor?: { id?: string; name?: string } | null
): PublishNotificationInput {
  const core = String(order.orderNumber || order.id || '').trim().toUpperCase();
  const company = order.taxInvoiceDetails?.companyName || order.customerName || order.orderNumber;
  const taxIdSnippet = order.taxInvoiceDetails?.taxId
    ? ` · เลขผู้เสียภาษี ${order.taxInvoiceDetails.taxId}`
    : '';

  return {
    eventKey: `tax_invoice_order::${core}`,
    type: 'tax_invoice_request',
    severity: 'warning',
    categoryLabel: 'ขอใบกำกับภาษี',
    title: `ขอใบกำกับภาษี · ${company}`,
    subtitle: `ออเดอร์ ${order.orderNumber || order.id}${taxIdSnippet}`,
    actorId: actor?.id || order.salespersonId || null,
    actorName: actor?.name || order.salespersonName || 'พนักงานขาย',
    targetTab: 'sales_billing',
    referenceId: order.orderNumber || order.id,
    metadata: {
      orderNumber: order.orderNumber,
    },
  };
}

export function buildShopeeTaxImportNotificationPayload(params: {
  count: number;
  matchedCount: number;
  fileName?: string;
  actor?: { id?: string; name?: string } | null;
}): PublishNotificationInput {
  return {
    eventKey: `tax_invoice_shopee::${Date.now()}::${params.count}`,
    type: 'tax_invoice_request',
    severity: 'info',
    categoryLabel: 'ใบกำกับภาษีออนไลน์',
    title: `นำเข้าใบกำกับภาษีใหม่ ${params.count} ออเดอร์`,
    subtitle:
      params.matchedCount > 0
        ? `จับคู่กับแผนจัดส่งแล้ว ${params.matchedCount} ออเดอร์${
            params.fileName ? ` · ${params.fileName}` : ''
          }`
        : `บันทึกเข้าระบบรอจับคู่ออเดอร์${params.fileName ? ` · ${params.fileName}` : ''}`,
    actorId: params.actor?.id || null,
    actorName: params.actor?.name || 'แอดมินออนไลน์',
    targetTab: 'online_delivery',
    referenceId: params.fileName || undefined,
  };
}

export function buildTransferSlipNotificationPayload(params: {
  count: number;
  categoryLabel: string;
  workDate: string;
  driverName?: string;
  actor?: { id?: string; name?: string } | null;
}): PublishNotificationInput {
  const driverPart = params.driverName ? ` · ${params.driverName}` : '';
  return {
    eventKey: `transfer_slip::${params.workDate}::${params.categoryLabel}::${Date.now()}`,
    type: 'transfer_slip_uploaded',
    severity: 'success',
    categoryLabel: 'สลิปโอนเงินใหม่',
    title: `อัปโหลดสลิปโอน ${params.count} รูป (${params.categoryLabel})`,
    subtitle: `วันที่วิ่งงาน ${params.workDate}${driverPart}`,
    actorId: params.actor?.id || null,
    actorName: params.actor?.name || 'เจ้าหน้าที่',
    targetTab: 'hired_transfer_slips',
    referenceId: params.workDate,
  };
}

export function buildChatNotificationPayload(params: {
  messageId: string;
  senderId: string;
  senderName: string;
  content: string;
  hasImage?: boolean;
  isPinned?: boolean;
  isMentionAll?: boolean;
  mentionTargetUserIds?: string[];
  isDirectMessage?: boolean;
  dmTargetUserId?: string;
  roomId?: string;
  roomName?: string;
}): PublishNotificationInput {
  const preview =
    params.content.trim() || (params.hasImage ? 'ส่งรูปภาพใหม่ในห้องแชท' : 'ส่งข้อความใหม่');
  const snippet = preview.length > 120 ? `${preview.slice(0, 120)}…` : preview;
  const roomTag =
    params.roomId && params.roomId !== 'main' && params.roomName
      ? ` · ห้อง ${params.roomName}`
      : '';

  if (params.isDirectMessage && params.dmTargetUserId) {
    return {
      eventKey: `chat_dm::${params.messageId}`,
      type: 'chat_message',
      severity: 'info',
      categoryLabel: 'ข้อความส่วนตัว (DM)',
      title: `${params.senderName} ส่งข้อความส่วนตัวถึงคุณ`,
      subtitle: snippet,
      actorId: params.senderId,
      actorName: params.senderName,
      targetTab: 'chat_lounge',
      referenceId: params.roomId || params.messageId,
      targetUserIds: [params.dmTargetUserId],
      metadata: {
        isDirectMessage: true,
        isMention: true,
        roomId: params.roomId || null,
      },
    };
  }

  if (params.isPinned) {
    return {
      eventKey: `chat_pin::${params.messageId}`,
      type: 'chat_message',
      severity: 'warning',
      categoryLabel: 'ปักหมุดในห้องแชท',
      title: `${params.senderName} ปักหมุดข้อความ${roomTag || 'ในห้องแชท'}`,
      subtitle: snippet,
      actorId: params.senderId,
      actorName: params.senderName,
      targetTab: 'chat_lounge',
      referenceId: params.roomId || params.messageId,
      metadata: { isPinned: true, roomId: params.roomId || 'main' },
    };
  }

  const isTargetedMention =
    Array.isArray(params.mentionTargetUserIds) && params.mentionTargetUserIds.length > 0;

  if (params.isMentionAll || isTargetedMention) {
    return {
      eventKey: `chat_mention::${params.messageId}`,
      type: 'chat_message',
      severity: 'info',
      categoryLabel: params.isMentionAll ? 'แท็กทุกคนในห้องแชท' : 'แท็กคุณในห้องแชท',
      title: params.isMentionAll
        ? `${params.senderName} แท็กทุกคน${roomTag || 'ในห้องแชท'}`
        : `${params.senderName} แท็กคุณ${roomTag || 'ในห้องแชท'}`,
      subtitle: snippet,
      actorId: params.senderId,
      actorName: params.senderName,
      targetTab: 'chat_lounge',
      referenceId: params.roomId || params.messageId,
      targetUserIds: params.isMentionAll ? null : params.mentionTargetUserIds || null,
      metadata: {
        isMention: true,
        isMentionAll: Boolean(params.isMentionAll),
        roomId: params.roomId || 'main',
      },
    };
  }

  return {
    eventKey: `chat_msg::${params.messageId}`,
    type: 'chat_message',
    severity: 'info',
    categoryLabel: params.roomName ? `ห้อง ${params.roomName}` : 'ห้องแชททีม',
    title: `ข้อความใหม่จาก ${params.senderName}${roomTag}`,
    subtitle: snippet,
    actorId: params.senderId,
    actorName: params.senderName,
    targetTab: 'chat_lounge',
    referenceId: params.roomId || params.messageId,
    metadata: { isMention: false, roomId: params.roomId || 'main' },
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
