// TOTAL Solution — Web Push Service Worker Handler
// Imported by the main Workbox Service Worker via workbox.importScripts

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {
      title: 'แจ้งเตือนใหม่ · TOTAL Solution',
      body: event.data.text(),
    };
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : 'แจ้งเตือนใหม่ · TOTAL Solution';
  const body = typeof payload.body === 'string' ? payload.body.trim() : '';
  const tag =
    typeof payload.tag === 'string' && payload.tag.trim()
      ? payload.tag.trim()
      : `iora-push-${Date.now()}`;
  const targetTab = typeof payload.targetTab === 'string' ? payload.targetTab : '';
  const referenceId = typeof payload.referenceId === 'string' ? payload.referenceId : '';
  const safeUrl =
    typeof payload.url === 'string' && payload.url.startsWith('/')
      ? payload.url
      : targetTab
        ? `/?notifTab=${encodeURIComponent(targetTab)}${
            referenceId ? `&notifRef=${encodeURIComponent(referenceId)}` : ''
          }`
        : '/';

  const options = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    vibrate: [140, 60, 140],
    data: {
      url: safeUrl,
      targetTab,
      referenceId,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const targetUrl = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  const targetTab = typeof data.targetTab === 'string' ? data.targetTab : '';
  const referenceId = typeof data.referenceId === 'string' ? data.referenceId : '';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            if (targetTab) {
              client.postMessage({
                type: 'IORA_PUSH_NAVIGATE',
                targetTab,
                referenceId,
              });
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});
