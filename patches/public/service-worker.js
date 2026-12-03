const CACHE_NAME = 'personal-cobano-shell-v2.2.2';
const APP_SHELL = [
  '/',
  '/styles.css?v=2.2.0',
  '/app.js?v=2.2.2',
  '/manifest.json',
  '/logo-cobano.png',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put('/', copy)); return response;
    }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(request, copy)); }
    return response;
  })));
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; }
  catch { payload = { body: event.data ? event.data.text() : '' }; }
  const title = payload.title || 'PERSONAL CÓBANO';
  const options = {
    body: payload.body || 'Tienes un nuevo aviso administrativo. Abre la aplicación para consultar los detalles.',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: payload.url || '/?view=dashboard' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/?view=dashboard', self.location.origin);
  const safeUrl = target.origin === self.location.origin ? target.href : new URL('/?view=dashboard', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
    const client = clients.find(item => new URL(item.url).origin === self.location.origin);
    if (client) {
      if (typeof client.navigate === 'function') {
        const navigated = await client.navigate(safeUrl);
        return (navigated || client).focus();
      }
      return client.focus();
    }
    return self.clients.openWindow(safeUrl);
  }));
});
