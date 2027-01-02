const CACHE_NAME = 'event-community-pwa-v2';
const SHELL_FILES = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/tech-community-192.png',
  '/icons/tech-community-512.png',
  '/icons/tech-community-512-maskable.png',
];

// Offline-safe editorial pages are explicitly enumerated. /ai-tools/ is a
// live release-status guide and intentionally stays network-only. Published
// catalog data can be revoked and must never be an offline navigation source.
const OFFLINE_STATIC_PATHS = new Set([
  '/',
  '/about/',
  '/guides/',
  '/guides/discord-event-discovery/',
  '/guides/find-tech-events/',
  '/guides/first-conference/',
  '/guides/kansai-events/',
  '/guides/student-hackathons/',
  '/guides/student-support/',
]);

function navigationCacheKey(url) {
  if (url.search) return null;
  const path = url.pathname.endsWith('/') ? url.pathname : url.pathname + '/';
  if (path === '/offline/' || path === '/offline.html/') return '/offline.html';
  return OFFLINE_STATIC_PATHS.has(path) ? path : null;
}

// Keep the online response authoritative even if cache storage fails. A
// definitive removal or privacy directive invalidates the prior offline copy.
async function updateNavigationCache(key, response) {
  if (!key) return;
  const cacheControl = response.headers.get('cache-control') ?? '';
  const privateResponse = /\b(?:private|no-store)\b/i.test(cacheControl);
  try {
    if (privateResponse || response.status === 404 || response.status === 410) {
      const cache = await caches.open(CACHE_NAME);
      await cache.delete(key);
    } else if (response.ok && response.type === 'basic' && !response.redirected) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(key, response.clone());
    }
  } catch {
    // Cache storage is optional; never replace a valid network response.
  }
}

// Cloudflare redirects /offline.html to /offline. A cached redirected
// response cannot satisfy a navigation request whose redirect mode is manual.
// Rewrap the decoded body without redirect metadata, keeping security headers.
function navigationResponse(response) {
  if (!response) return Response.error();
  if (!response.redirected) return response;
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(SHELL_FILES);
      await self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (cacheNames) => {
      await Promise.all(
        cacheNames
          .filter(
            (cacheName) => cacheName.startsWith('event-community-pwa-') && cacheName !== CACHE_NAME,
          )
          .map((cacheName) => caches.delete(cacheName)),
      );
      await self.clients.claim();
    }),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          await updateNavigationCache(navigationCacheKey(url), response);
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const key = navigationCacheKey(url);
          const cached =
            (key && (await cache.match(key))) ||
            (await cache.match('/offline.html')) ||
            (await cache.match('/'));
          return navigationResponse(cached);
        }
      })(),
    );
    return;
  }

  if (!['style', 'script', 'image', 'font'].includes(request.destination)) return;

  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request);
        const cacheControl = response.headers.get('cache-control') ?? '';
        if (
          response.ok &&
          response.type === 'basic' &&
          !/\b(?:private|no-store)\b/i.test(cacheControl)
        ) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(request)) || Response.error();
      }
    })(),
  );
});
