import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { isSupabaseMissingTableError } from './chatLoungeService';
import type { PublishNotificationInput } from './notificationService';
import type { NotificationSubscriptions } from '../utils/realtimeNotifications';

export interface WebPushServerConfig {
  configured: boolean;
  publicKey: string | null;
}

let cachedServerConfig: WebPushServerConfig | null = null;

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function isIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  return (
    /iphone|ipad|ipod/.test(ua) ||
    (ua.includes('macintosh') && 'ontouchend' in document)
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function fetchWebPushServerConfig(forceRefresh = false): Promise<WebPushServerConfig> {
  if (cachedServerConfig && !forceRefresh) return cachedServerConfig;
  try {
    const res = await fetch('/api/push/config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { configured: false, publicKey: null };
    }
    const json = await res.json();
    const publicKey =
      typeof json?.publicKey === 'string' && json.publicKey.trim()
        ? json.publicKey.trim()
        : null;
    cachedServerConfig = {
      configured: Boolean(json?.configured && publicKey),
      publicKey,
    };
    return cachedServerConfig;
  } catch {
    return { configured: false, publicKey: null };
  }
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) {
      return await navigator.serviceWorker.ready;
    }
    // Wait briefly for vite-plugin-pwa auto-registration
    const timeoutPromise = new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), 5000)
    );
    return await Promise.race([navigator.serviceWorker.ready, timeoutPromise]);
  } catch {
    return null;
  }
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  const reg = await getReadyServiceWorkerRegistration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function savePushSubscriptionToSupabase(params: {
  subscription: PushSubscription;
  userId: string;
  userName: string;
  roleId: string;
  subscriptions: NotificationSubscriptions;
}): Promise<{ ok: boolean; schemaMissing?: boolean; error?: string }> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase' };
  }
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, error: 'ไม่สามารถเชื่อมต่อ Supabase ได้' };
  }

  const subJson = params.subscription.toJSON();
  const endpoint = String(subJson.endpoint || params.subscription.endpoint || '').trim();
  const p256dh = String(subJson.keys?.p256dh || '').trim();
  const auth = String(subJson.keys?.auth || '').trim();

  if (!endpoint.startsWith('https://') || !p256dh || !auth) {
    return { ok: false, error: 'ข้อมูลอุปกรณ์รับ Push ไม่ครบถ้วน กรุณาลองใหม่อีกครั้ง' };
  }

  const { error } = await supabase.from('app_push_subscriptions').upsert(
    {
      endpoint,
      p256dh,
      auth,
      user_id: params.userId,
      user_name: params.userName,
      role_id: params.roleId,
      watch_orders: params.subscriptions.watchOrders,
      watch_deliveries: params.subscriptions.watchDeliveries,
      watch_checkins: params.subscriptions.watchCheckIns,
      watch_tax_invoices: params.subscriptions.watchTaxInvoices,
      watch_transfer_slips: params.subscriptions.watchTransferSlips,
      watch_chat: params.subscriptions.watchChat,
      user_agent:
        typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 240) : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' }
  );

  if (error) {
    if (isSupabaseMissingTableError(error)) {
      return {
        ok: false,
        schemaMissing: true,
        error: 'ยังไม่ได้รัน SQL สร้างตาราง app_push_subscriptions ใน Supabase',
      };
    }
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

export async function subscribeCurrentDeviceToWebPush(params: {
  userId: string;
  userName: string;
  roleId: string;
  subscriptions: NotificationSubscriptions;
}): Promise<{ ok: boolean; schemaMissing?: boolean; needsIOSHomeScreen?: boolean; error?: string }> {
  if (isIOSDevice() && !isStandalonePWA()) {
    return {
      ok: false,
      needsIOSHomeScreen: true,
      error: 'บน iPhone/iPad ต้องกด "เพิ่มไปยังหน้าจอโฮม" ก่อนเปิดรับแจ้งเตือนตอนล็อกจอ',
    };
  }

  if (!isWebPushSupported()) {
    return {
      ok: false,
      error: 'เบราว์เซอร์นี้ไม่รองรับการส่ง Web Push แบบพื้นหลัง',
    };
  }

  const config = await fetchWebPushServerConfig(true);
  if (!config.configured || !config.publicKey) {
    return {
      ok: false,
      error: 'ยังไม่ได้ตั้งค่า VAPID_PUBLIC_KEY และ VAPID_PRIVATE_KEY บนเซิร์ฟเวอร์ (Vercel)',
    };
  }

  let permission = window.Notification.permission;
  if (permission === 'default') {
    permission = await window.Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      error:
        permission === 'denied'
          ? 'เบราว์เซอร์บล็อกการแจ้งเตือนไว้ กรุณาอนุญาตที่ไอคอนแม่กุญแจบนแถบ URL'
          : 'ยังไม่ได้อนุญาตการแจ้งเตือน',
    };
  }

  const reg = await getReadyServiceWorkerRegistration();
  if (!reg) {
    return {
      ok: false,
      error: 'Service Worker ยังไม่พร้อมทำงาน กรุณารีเฟรชหน้าเว็บแล้วลองใหม่อีกครั้ง',
    };
  }

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'ลงทะเบียนรับ Web Push ไม่สำเร็จ',
      };
    }
  }

  return await savePushSubscriptionToSupabase({
    subscription: sub,
    userId: params.userId,
    userName: params.userName,
    roleId: params.roleId,
    subscriptions: params.subscriptions,
  });
}

export async function syncExistingPushSubscriptionMetadata(params: {
  userId: string;
  userName: string;
  roleId: string;
  subscriptions: NotificationSubscriptions;
}): Promise<boolean> {
  const existing = await getActivePushSubscription();
  if (!existing) return false;
  const res = await savePushSubscriptionToSupabase({
    subscription: existing,
    ...params,
  });
  return res.ok;
}

export async function unsubscribeCurrentDeviceFromWebPush(): Promise<boolean> {
  const sub = await getActivePushSubscription();
  if (!sub) return true;

  const endpoint = sub.endpoint;
  try {
    await sub.unsubscribe();
  } catch {
    // continue deleting from DB even if browser unsubscribe threw
  }

  const supabase = getSupabaseClient();
  if (supabase && endpoint) {
    await supabase.from('app_push_subscriptions').delete().eq('endpoint', endpoint);
  }
  return true;
}

/**
 * Determine whether a notification event qualifies for background Web Push delivery:
 * - All operational categories (orders, deliveries, check-ins, tax invoices, transfer slips) -> YES
 * - Chat messages -> ONLY 1-on-1 direct messages, @mentions (@ชื่อ / @ทุกคน), or pinned announcements
 */
export function shouldDeliverWebPushForEvent(input: PublishNotificationInput): boolean {
  if (input.type === 'chat_message') {
    const meta = input.metadata || {};
    const hasTargets =
      Array.isArray(input.targetUserIds) && input.targetUserIds.length > 0;
    return Boolean(
      meta.isDirectMessage || meta.isMention || meta.isMentionAll || meta.isPinned || hasTargets
    );
  }
  return true;
}

/**
 * Fire-and-forget call to `/api/push/send` so background / lock-screen devices receive Web Push.
 */
export async function triggerWebPushDelivery(input: PublishNotificationInput): Promise<void> {
  if (!shouldDeliverWebPushForEvent(input)) return;
  if (typeof fetch === 'undefined') return;

  try {
    await fetch('/api/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        eventKey: input.eventKey,
        type: input.type,
        title: input.title,
        subtitle: input.subtitle,
        actorId: input.actorId || null,
        targetTab: input.targetTab,
        referenceId: input.referenceId || null,
        targetUserIds: input.targetUserIds || null,
        metadata: input.metadata || {},
      }),
    });
  } catch {
    // Non-blocking: realtime in-app notifications still succeed independently
  }
}
