import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

// Exercise the pinned Cloudflare asset router. Astro preview alone does not
// reproduce its /offline.html -> /offline redirect.
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = require(
  require.resolve('miniflare', { paths: [dirname(require.resolve('wrangler'))] }),
);
const eventPath = '/events/synthetic-revocable/';
const noStoreHtml = '<h1>Synthetic published event</h1>';
function fixture(port = 0, revoked = false) {
  return new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port,
      modules: true,
      script: `export default {fetch(request,env){
        if(new URL(request.url).pathname === '${eventPath}')
          return new Response('${revoked ? '<h1>Synthetic unavailable event</h1>' : noStoreHtml}',{status:${revoked ? 404 : 200},headers:{'content-type':'text/html','cache-control':'no-store'}});
        if(${revoked} && new URL(request.url).pathname.replace(/\\/$/,'') === '/guides/kansai-events')
          return new Response('<h1>Synthetic removed guide</h1>',{status:404,headers:{'content-type':'text/html'}});
        if(${revoked} && new URL(request.url).pathname.replace(/\\/$/,'') === '/guides/first-conference')
          return new Response('<h1>Synthetic noncacheable guide</h1>',{headers:{'content-type':'text/html','cache-control':'private, no-store'}});
        return env.ASSETS.fetch(request);
      }}`,
      compatibilityDate: '2026-12-10',
      telemetry: { enabled: false },
      assets: {
        directory: resolve('dist'),
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
        assetConfig: { not_found_handling: '404-page', html_handling: 'auto-trailing-slash' },
      },
      outboundService: async () => {
        throw new Error('Unexpected external fixture request');
      },
    }),
  );
}

test('Cloudflare redirected PWA fallback works offline without exposing cached event data', async ({
  browser,
}) => {
  test.setTimeout(60000);
  let server = fixture();
  let serverRunning = true;
  const context = await browser.newContext();
  try {
    const url = await server.ready;
    const origin = url.origin;
    // Never load external assets, and do not intercept the local SW traffic.
    await context.route('https://**/*', (route) => route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/offline.html');
    await page.evaluate(async () => {
      await caches.open('event-community-pwa-v1');
      await caches.open('unrelated-fixture');
    });
    await page.goto(origin + '/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await expect(page.getByRole('heading', { level: 1 })).toContainText('次の技術イベントを、');
    const shell = await page.evaluate(async () => {
      const cache = await caches.open('event-community-pwa-v2');
      const fallback = await cache.match('/offline.html');
      return {
        old: (await caches.keys()).includes('event-community-pwa-v1'),
        unrelated: (await caches.keys()).includes('unrelated-fixture'),
        redirected: fallback?.redirected,
        url: fallback?.url,
        csp: fallback?.headers.get('Content-Security-Policy'),
      };
    });
    expect(shell.old).toBe(false);
    expect(shell.unrelated).toBe(true);
    expect(shell.redirected).toBe(true);
    expect(shell.url).toBe(origin + '/offline');

    // A formerly public result is not persisted (nor served if a stale cache
    // was left by any old client). Only synthetic data is injected here.
    await page.goto(origin + eventPath);
    await expect(page.getByRole('heading', { name: 'Synthetic published event' })).toBeVisible();
    const cached = await page.evaluate(async (path) => {
      const current = await caches.open('event-community-pwa-v2');
      const existing = Boolean(await current.match(path));
      await current.put(path, new Response('<h1>Synthetic revoked event</h1>'));
      const old = await caches.open('event-community-pwa-v1');
      await old.put(path, new Response('<h1>Synthetic older revoked event</h1>'));
      return existing;
    }, eventPath);
    expect(cached).toBe(false);
    await page.goto(origin + '/guides/student-support/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('学生支援');
    const guidePaths = ['/guides/kansai-events/', '/guides/first-conference/'];
    for (const path of guidePaths) {
      await page.goto(origin + path);
      expect(
        await page.evaluate(
          async (key) => Boolean(await (await caches.open('event-community-pwa-v2')).match(key)),
          path,
        ),
      ).toBe(true);
    }
    await page.goto(origin + '/');

    // Stop the actual origin. BrowserContext.setOffline alone does not
    // reliably disconnect service worker subrequests.
    await server.dispose();
    serverRunning = false;
    for (const path of ['/unvisited-offline-fixture', eventPath]) {
      const response = await page.goto(origin + path);
      expect(response?.status()).toBe(200);
      expect(response?.headers()['content-security-policy'] ?? null).toBe(shell.csp ?? null);
      expect(page.url()).toBe(origin + path);
      await expect(page.getByRole('heading', { name: 'オフラインです' })).toBeVisible();
      await expect(page.getByText('Synthetic revoked event')).toHaveCount(0);
    }
    await page.getByRole('link', { name: 'トップページに戻る' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('次の技術イベントを、');

    await page.goto(origin + '/guides/student-support/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('学生支援');

    // Restore the same local origin; the network remains authoritative.
    server = fixture(Number(url.port), true);
    serverRunning = true;
    await server.ready;
    const recovered = await page.goto(origin + eventPath);
    expect(recovered?.status()).toBe(404);
    expect(recovered?.headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('heading', { name: 'Synthetic unavailable event' })).toBeVisible();

    // A known static page that is removed or marks itself private/no-store
    // must not be resurrected by its prior cached copy on a second outage.
    for (const [index, path] of guidePaths.entries()) {
      const updated = await page.goto(origin + path.slice(0, -1));
      expect(updated?.status()).toBe(index === 0 ? 404 : 200);
      expect(
        await page.evaluate(
          async (key) => Boolean(await (await caches.open('event-community-pwa-v2')).match(key)),
          path,
        ),
      ).toBe(false);
    }
    await server.dispose();
    serverRunning = false;
    for (const path of guidePaths) {
      await page.goto(origin + path);
      await expect(page.getByRole('heading', { name: 'オフラインです' })).toBeVisible();
    }
  } finally {
    await context.close();
    if (serverRunning) await server.dispose();
  }
});
