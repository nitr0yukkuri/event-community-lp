const CACHE_NAME = 'event-community-pwa-v2';
const SHELL_FILES = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/tech-community-192.png',
  '/icons/tech-community-512.png',
  '/icons/tech-community-512-maskable.png',
];

// Only known static pages may be served from cache. Published event data can
// be revoked and must never become available through an offline navigation.
function cacheableNavigation(url) {
  return (
    !url.search &&
    (url.pathname === '/' ||
      /^\/(?:about|guides(?:\/[a-z0-9-]+)?|offline(?:\.html)?)\/?$/.test(url.pathname))
  );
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
          const cacheControl = response.headers.get('cache-control') ?? '';
          if (
            response.ok &&
            response.type === 'basic' &&
            !response.redirected &&
            cacheableNavigation(url) &&
            !/\b(?:private|no-store)\b/i.test(cacheControl)
          ) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const cached =
            (cacheableNavigation(url) && (await cache.match(request))) ||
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
