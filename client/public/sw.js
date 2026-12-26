const SERVICE_WORKER_VERSION = new URL(self.location.href).searchParams.get('v') || 'unknown';
const CACHE_NAME = `family-shopping-app-v${SERVICE_WORKER_VERSION}`;
const APP_SHELL = [
  '/', '/index.html', '/favicon.svg', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-icon-512.png', '/icons/apple-touch-icon.png',
];
// The build includes lazy page chunks for an offline restart on the first visit.
const OFFLINE_ASSETS = [];
const PAGE_WAIT_MS = 200;

// The host can return the SPA's HTML with status 200 for a missing hashed file.
function isAsset(response) {
  return response.ok && !response.redirected && !/^text\/html/i.test(response.headers.get('Content-Type') || '');
}

async function cacheAppShell(cache) {
  // An update can reuse the active worker's URL. Keep its page usable if
  // downloading the new release is interrupted.
  const page = await fetch('/index.html');
  if (!page.ok || page.redirected) throw new Error('App shell unavailable');
  const html = await page.clone().text();
  const assetPaths = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)).map((match) => match[1]);
  if (!assetPaths.length) throw new Error('Missing app assets');
  // Both URLs serve the same page. A second request to / can get stuck
  // behind the very navigation that needed the saved shell.
  const files = APP_SHELL.filter(path => path !== '/' && path !== '/index.html');
  const assets = [...new Set([...assetPaths, ...OFFLINE_ASSETS])];
  await Promise.all([cache.addAll(files), ...assets.map(async path => {
    const response = await fetch(path);
    if (!isAsset(response)) throw new Error('Missing app asset');
    await cache.put(path, response);
  })]);
  await cache.put('/', page.clone());
  await cache.put('/index.html', page);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then(cacheAppShell));
  self.skipWaiting();
});

async function pruneCaches() {
  // Open pages may still need the previous release's chunks. An interrupted
  // install can leave a newer cache without the final index.html write.
  let keptPrevious = false;
  for (const name of (await caches.keys()).reverse()) {
    if (!name.startsWith('family-shopping-app-v') || name === CACHE_NAME) continue;
    if (!keptPrevious && await caches.match('/index.html', { cacheName: name })) {
      keptPrevious = true;
    } else {
      await caches.delete(name);
    }
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(pruneCaches());
  self.clients.claim();
});

function openPage(request, url) {
  const savedPage = () => caches.match('/index.html', { cacheName: CACHE_NAME });
  const network = fetch(request).catch(savedPage);
  // Give the latest release a head start. Only a plain list launch can use
  // the installed shell while online. Reloads and invite links still wait.
  if (request.cache !== 'default' || url.search || !/^\/(?:grocery-list(?:\/[\w-]+)?)?$/.test(url.pathname)) {
    return network;
  }

  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(resolve, PAGE_WAIT_MS); });
  const fallback = slow.then(savedPage).then(hit => hit || network, () => network);
  return Promise.race([network, fallback]).finally(() => clearTimeout(timer));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(openPage(request, url));
    return;
  }

  if (!url.pathname.startsWith('/assets/') && !APP_SHELL.includes(url.pathname)) {
    return;
  }

  // Keep the worker alive until a lazy route is persisted, even on a quick close.
  const response = caches.open(CACHE_NAME).then(async cache => {
    const asset = url.pathname.startsWith('/assets/');
    const hit = await cache.match(request);
    if (hit && (!asset || isAsset(hit))) return { result: hit };
    if (asset) {
      // Only hashed assets are safe to reuse across releases.
      const previous = (await caches.keys()).find(name =>
        name.startsWith('family-shopping-app-v') && name !== CACHE_NAME);
      const old = previous && await caches.match(request, { cacheName: previous });
      if (old && isAsset(old)) return { result: old };
    }
    const result = await fetch(request);
    if (asset && !isAsset(result)) return { result: Response.error() };
    return { result, written: result.ok ? cache.put(request, result.clone()) : undefined };
  });
  event.waitUntil(response.then(({ written }) => written).catch(() => undefined));
  event.respondWith(response.then(({ result }) => result));
});
