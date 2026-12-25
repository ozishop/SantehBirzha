const CACHE_VERSION = 'v22';
const STATIC_CACHE = `santehbirzha-static-${CACHE_VERSION}`;
const DATA_CACHE = `santehbirzha-data-${CACHE_VERSION}`;
const PUSH_IDENTITY_CACHE_KEY = 'push-identity-json';
const LEGACY_IDENTITY_CACHE_KEY = 'push-identity-key';
const BADGE_CACHE_KEY = 'app-badge-count-json';
const PUSH_BROADCAST_CHANNEL = 'santehbirzha-push';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './apple-touch-icon.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-512x512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            fetch(url, { cache: 'no-store' }).then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== DATA_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (event.data.type === 'SYNC_APP_BADGE') {
    event.waitUntil(applyAppBadge(event.data.count));
    return;
  }

  if (event.data.type === 'SAVE_PUSH_IDENTITY') {
    const viewerKey = String(event.data.viewerKey || '').trim();
    if (!viewerKey) return;

    const identityPayload = JSON.stringify({
      viewerKey,
      userId: event.data.userId || null,
      email: event.data.email || null,
      userAgent: event.data.userAgent || (self.navigator && self.navigator.userAgent) || null,
    });

    event.waitUntil(
      caches.open(DATA_CACHE).then((cache) =>
        Promise.all([
          cache.put(
            new Request(PUSH_IDENTITY_CACHE_KEY),
            new Response(identityPayload, {
              headers: { 'Content-Type': 'application/json' },
            })
          ),
          cache.put(new Request(LEGACY_IDENTITY_CACHE_KEY), new Response(viewerKey)),
        ])
      )
    );
  }
});

async function readBadgeCount() {
  try {
    const cache = await caches.open(DATA_CACHE);
    const res = await cache.match(new Request(BADGE_CACHE_KEY));
    if (!res) return 0;
    const data = await res.json();
    const num = Number(data && data.count);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
  } catch {
    return 0;
  }
}

async function writeBadgeCount(count) {
  try {
    const clean = Math.max(0, Math.floor(Number(count) || 0));
    const cache = await caches.open(DATA_CACHE);
    await cache.put(
      new Request(BADGE_CACHE_KEY),
      new Response(JSON.stringify({ count: clean }), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Non-fatal cache error
  }
}

async function applyAppBadge(rawCount) {
  const count = Math.max(0, Math.floor(Number(rawCount) || 0));
  await writeBadgeCount(count);
  try {
    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (count > 0) {
        await self.navigator.setAppBadge(count);
      } else if (typeof self.navigator.clearAppBadge === 'function') {
        await self.navigator.clearAppBadge();
      } else {
        await self.navigator.setAppBadge(0);
      }
    }
  } catch {
    // Badging API not permitted or unsupported in this browser
  }
  return count;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (
    url.pathname.endsWith('/sw.js') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.includes('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  if (request.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.status === 200) {
            const copy = response.clone();
            caches
              .open(STATIC_CACHE)
              .then((cache) => cache.put('./index.html', copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  if (url.origin === self.location.origin && url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.status === 200) {
            const copy = response.clone();
            caches
              .open(STATIC_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        });
      })
    );
  }
});

// Pure JS deduplication window (5.5 seconds) so rapid duplicate pushes stay silent without skipping showNotification
const recentNotifications = new Map();

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

self.addEventListener('push', (event) => {
  let payload = {
    title: 'СантехБиржа — новое уведомление',
    body: 'У вас новое сообщение или заявка',
    url: '/',
    tag: 'santehbirzha-chat',
    threadId: null,
    orderId: null,
    messageId: null,
    eventId: `push-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    timestamp: Date.now(),
    badgeCount: null,
    incrementBadge: true,
    isTest: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
        tag: parsed.tag || payload.tag,
        threadId: parsed.threadId || null,
        orderId: parsed.orderId || null,
        messageId: parsed.messageId || null,
        eventId: parsed.eventId || parsed.messageId || payload.eventId,
        timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
        badgeCount: typeof parsed.badgeCount === 'number' ? parsed.badgeCount : null,
        incrementBadge: parsed.incrementBadge !== false,
        isTest: Boolean(parsed.isTest),
      };
    } catch {
      const txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  const dedupKey = payload.messageId || payload.eventId || `${payload.tag}|${payload.title}|${payload.body}`;
  const now = Date.now();
  const lastTime = recentNotifications.get(dedupKey);
  const isDuplicate = Boolean(lastTime && now - lastTime < 5500);
  recentNotifications.set(dedupKey, now);

  if (recentNotifications.size > 100) {
    for (const [key, ts] of recentNotifications.entries()) {
      if (now - ts > 15000) recentNotifications.delete(key);
    }
  }

  const notificationOptions = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag,
    timestamp: payload.timestamp,
    vibrate: isDuplicate ? [80] : [300, 150, 300, 150, 300],
    requireInteraction: !isDuplicate,
    silent: isDuplicate,
    renotify: !isDuplicate,
    actions: [{ action: 'open', title: 'Открыть' }],
    data: {
      url: payload.url,
      threadId: payload.threadId,
      orderId: payload.orderId,
      messageId: payload.messageId,
      eventId: payload.eventId,
    },
  };

  const updateBadgePromise = (async () => {
    if (isDuplicate) return;
    if (typeof payload.badgeCount === 'number' && Number.isFinite(payload.badgeCount)) {
      await applyAppBadge(payload.badgeCount);
      return;
    }
    if (payload.incrementBadge) {
      const current = await readBadgeCount();
      const next = payload.isTest ? Math.max(1, current + 1) : current + 1;
      await applyAppBadge(next);
    }
  })();

  const broadcastToClients = () => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(PUSH_BROADCAST_CHANNEL);
        bc.postMessage({ type: 'PUSH_NOTIFICATION_RECEIVED', payload });
        bc.close();
      }
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }

    return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        client.postMessage({
          type: 'PUSH_NOTIFICATION_RECEIVED',
          payload,
        });
      }
    });
  };

  event.waitUntil(
    self.registration
      .showNotification(payload.title, notificationOptions)
      .catch(() =>
        self.registration.showNotification(payload.title, {
          body: payload.body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: payload.tag,
          silent: isDuplicate,
          data: notificationOptions.data,
        })
      )
      .then(() => {
        Promise.all([
          updateBadgePromise.catch(() => {}),
          broadcastToClients().catch(() => {}),
        ]).catch(() => {});
      })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async function () {
      try {
        let applicationServerKey =
          event.oldSubscription &&
          event.oldSubscription.options &&
          event.oldSubscription.options.applicationServerKey
            ? event.oldSubscription.options.applicationServerKey
            : null;

        if (!applicationServerKey) {
          const resp = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
          const data = await resp.json();
          if (data && data.publicKey) {
            applicationServerKey = urlBase64ToUint8Array(String(data.publicKey));
          }
        }

        if (!applicationServerKey) return;

        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
        if (!newSub) return;

        const cache = await caches.open(DATA_CACHE);
        let identity = null;
        const cachedJsonRes = await cache.match(new Request(PUSH_IDENTITY_CACHE_KEY));
        if (cachedJsonRes) {
          try {
            identity = await cachedJsonRes.json();
          } catch {
            identity = null;
          }
        }
        if (!identity || !identity.viewerKey) {
          const legacyRes = await cache.match(new Request(LEGACY_IDENTITY_CACHE_KEY));
          const legacyKey = legacyRes ? await legacyRes.text() : '';
          if (legacyKey) {
            identity = { viewerKey: legacyKey };
          }
        }

        if (identity && identity.viewerKey) {
          await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              viewerKey: identity.viewerKey,
              userId: identity.userId || null,
              email: identity.email || null,
              userAgent:
                identity.userAgent || (self.navigator && self.navigator.userAgent) || null,
              oldEndpoint: event.oldSubscription ? event.oldSubscription.endpoint : null,
              subscription: typeof newSub.toJSON === 'function' ? newSub.toJSON() : newSub,
            }),
          });
        }
      } catch {
        // Non-fatal background rotation error
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const threadId = data.threadId || null;
  const orderId = data.orderId || null;
  let targetUrl = data.url || '/';
  if (threadId && (targetUrl === './' || targetUrl === '/')) {
    targetUrl = `/?openThread=${encodeURIComponent(threadId)}`;
  } else if (orderId && (targetUrl === './' || targetUrl === '/')) {
    targetUrl = `/?order=${encodeURIComponent(orderId)}`;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus().then((focusedClient) => {
            const target = focusedClient || client;
            target.postMessage({
              type: 'CHAT_NOTIFICATION_CLICK',
              threadId,
              orderId,
              url: targetUrl,
            });
            return target;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
