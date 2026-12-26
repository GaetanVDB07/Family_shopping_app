const SERVICE_WORKER_VERSION = new URL(self.location.href).searchParams.get('v') || 'unknown';
const CACHE_NAME = `family-shopping-app-v${SERVICE_WORKER_VERSION}`;
const APP_SHELL = [
  '/', '/index.html', '/favicon.svg', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-icon-512.png', '/icons/apple-touch-icon.png',
];
// The build includes lazy page chunks for an offline restart on the first visit.
const OFFLINE_ASSETS = [];

async function cacheDiscoveredAssets(cache) {
  const response = (await cache.match('/index.html')) ?? (await fetch('/index.html'));
  const html = await response.text();
  const assetPaths = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)).map((match) => match[1]);
  await cache.addAll([...new Set([...assetPaths, ...OFFLINE_ASSETS])]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL);
      await cacheDiscoveredAssets(cache);
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(cacheNames.filter((name) =>
        name.startsWith('family-shopping-app-v') && name !== CACHE_NAME
      ).map((name) => caches.delete(name))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/index.html')),
    );
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      (!url.pathname.startsWith('/assets/') && !APP_SHELL.includes(url.pathname))) {
    return;
  }

  // Keep the worker alive until a lazy route is persisted, even on a quick close.
  const response = caches.open(CACHE_NAME).then(async cache => {
    const hit = await cache.match(request);
    if (hit) return { result: hit };
    const result = await fetch(request);
    return { result, written: result.ok ? cache.put(request, result.clone()) : undefined };
  });
  event.waitUntil(response.then(({ written }) => written).catch(() => undefined));
  event.respondWith(response.then(({ result }) => result));
});
