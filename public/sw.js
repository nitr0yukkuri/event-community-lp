const CACHE_NAME = 'event-community-pwa-v1';
const SHELL_FILES = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/tech-community-192.png',
  '/icons/tech-community-512.png',
  '/icons/tech-community-512-maskable.png',
];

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
            !url.search &&
            !/\b(?:private|no-store)\b/i.test(cacheControl)
          ) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          return (
            (await caches.match(request)) ||
            (await caches.match('/offline.html')) ||
            (await caches.match('/'))
          );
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
        return (await caches.match(request)) || Response.error();
      }
    })(),
  );
});
