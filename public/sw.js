/* MrTradeAssassin offline shell and static-asset cache. Never cache API, auth, or trading data. */
const CACHE_PREFIX = 'mta-shell-';
const CACHE_VERSION = 'v2';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const SHELL_URLS = ['/', '/index.html', '/mrtradeassassin-logo.webp', '/manifest.webmanifest'];
const MAX_STATIC_ENTRIES = 100;
const NETWORK_TIMEOUT_MS = 4500;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(SHELL_URLS.map(async url => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await cache.put(url, response);
      } catch (_) {
        // Do not fail installation just because the network briefly drops.
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isCacheableStaticRequest(request, url) {
  if (request.method !== 'GET' || url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/callback')) return false;
  return /\.(?:js|css|woff2?|ttf|otf|svg|png|jpe?g|webp|avif|ico)$/i.test(url.pathname);
}

async function networkWithTimeout(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_STATIC_ENTRIES) {
    await Promise.all(keys.slice(0, keys.length - MAX_STATIC_ENTRIES).map(key => cache.delete(key)));
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await networkWithTimeout(request);
        if (response && response.ok) {
          await cache.put('/index.html', response.clone());
          return response;
        }
      } catch (_) {
        // Serve the last successful app shell if navigation times out.
      }
      return (await cache.match(request)) || (await cache.match('/')) || (await cache.match('/index.html')) ||
        new Response('MrTradeAssassin is temporarily unavailable. Reconnect and try again.', {
          status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    })());
    return;
  }

  if (!isCacheableStaticRequest(request, url)) return;
  const refreshStaticAsset = async cache => {
    try {
      const response = await networkWithTimeout(request);
      if (response && response.ok && response.type !== 'opaque') {
        await cache.put(request, response.clone());
        await trimCache(cache);
      }
      return response;
    } catch (_) {
      return null;
    }
  };

  const cachePromise = caches.open(CACHE_NAME);
  const refreshPromise = cachePromise.then(cache => refreshStaticAsset(cache));
  // Extend the fetch event synchronously; refresh continues after the cached
  // response is returned, without delaying the page on slow connections.
  event.waitUntil(refreshPromise);
  event.respondWith((async () => {
    const cache = await cachePromise;
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await refreshPromise;
    return response || new Response('', { status: 504, statusText: 'Network unavailable' });
  })());
});
