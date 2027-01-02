/* global window, document, getComputedStyle */
// Use Cloudflare's pinned local static-assets runtime and Chromium, not a
// hand-implemented header parser. No production bindings or requests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { staticHeaders } from './static-headers.mjs';

const directory = resolve('dist');
const artifact = readFileSync(resolve(directory, '_headers'), 'utf8');
assert.equal(artifact, staticHeaders(directory), 'stale or missing build header');
const csp = artifact.match(/^ {2}Content-Security-Policy: (.+)$/m)[1];
assert.doesNotMatch(csp, /'unsafe-inline'|'unsafe-eval'/);
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = require(
  require.resolve('miniflare', { paths: [dirname(require.resolve('wrangler'))] }),
);
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    port: 0,
    modules: true,
    script: 'export default {fetch(){return new Response("not found",{status:404})}}',
    compatibilityDate: '2026-12-10',
    telemetry: { enabled: false },
    assets: {
      directory,
      routerConfig: { has_user_worker: false },
      assetConfig: { not_found_handling: '404-page', html_handling: 'auto-trailing-slash' },
    },
    outboundService: async () => {
      throw new Error('Unexpected external request');
    },
  }),
);
let browser;
try {
  const origin = (await mf.ready).origin;
  for (const [path, status] of [
    ['/', 200],
    ['/about/', 200],
    ['/guides/', 200],
    ['/guides/student-support/', 200],
    ['/offline.html', 200],
    ['/missing-static-fixture', 404],
    ['/sw.js', 200],
    ['/manifest.webmanifest', 200],
    ['/_headers', 404],
  ]) {
    const r = await fetch(origin + path);
    assert.equal(r.status, status, path);
    assert.equal(r.headers.get('content-security-policy'), csp, path);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', path);
    assert.equal(
      r.headers.get('permissions-policy'),
      'camera=(), microphone=(), geolocation=()',
      path,
    );
    await r.arrayBuffer();
  }
  browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {}),
  });
  const context = await browser.newContext();
  const external = [];
  // Stub every third-party request, including analytics. Synthetic IDs only.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (url.pathname === '/api/events' && url.searchParams.get('window') === '1')
        return route.fulfill({
          json: {
            events: [
              {
                slug: 'event-12345678-1234-1234-1234-123456789abc',
                name: 'Synthetic event',
                url: 'https://events.example.net/fixture',
              },
            ],
          },
        });
      return route.continue();
    }
    external.push(url.hostname);
    if (url.pathname === '/__csp_fixture_connect')
      return route.fulfill({
        contentType: 'text/plain',
        body: 'synthetic fixture',
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    if (
      url.hostname === 'www.googletagmanager.com' ||
      url.hostname === 'static.cloudflareinsights.com'
    )
      return route.fulfill({
        contentType: 'application/javascript',
        body: '/* synthetic analytics loader */',
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    return route.abort();
  });
  await context.addInitScript(() => {
    window.fixtureCsp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.fixtureCsp.push(event.effectiveDirective);
    });
  });
  const page = await context.newPage();
  await page.goto(origin + '/');
  await page.waitForLoadState('networkidle');
  assert.ok(await page.getByRole('heading', { level: 1 }).isVisible());
  assert.deepEqual(await page.evaluate(() => window.fixtureCsp), [], 'homepage CSP violations');
  if (await page.locator('#latest-events').count())
    await page.getByText('Synthetic event').waitFor();
  await page.evaluate(() =>
    Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('PWA registration timeout')), 10000),
      ),
    ]),
  );
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, {
    timeout: 10000,
  });
  assert.ok(await page.evaluate(() => navigator.serviceWorker.getRegistration('/')));
  const ga = await page.locator('script[data-ga4-id]').count();
  const cf = await page.locator('script[data-cf-token]').count();
  assert.equal(external.includes('www.googletagmanager.com'), Boolean(ga));
  assert.equal(external.includes('static.cloudflareinsights.com'), Boolean(cf));
  if (ga) assert.equal(await page.evaluate(() => typeof window.gtag), 'function');
  for (const path of [
    '/about/',
    '/guides/student-support/',
    '/offline.html',
    '/missing-static-fixture',
  ]) {
    await page.goto(origin + path);
    await page.waitForLoadState('networkidle');
    assert.ok(await page.getByRole('heading', { level: 1 }).isVisible());
    assert.deepEqual(await page.evaluate(() => window.fixtureCsp), [], path);
    if (path === '/offline.html')
      assert.equal(
        await page.locator('body').evaluate((element) => getComputedStyle(element).display),
        'grid',
        path + ' inline style',
      );
    if (path === '/missing-static-fixture')
      assert.equal(
        await page.locator('body').evaluate((element) => getComputedStyle(element).backgroundColor),
        'rgb(250, 250, 249)',
        path + ' inline style',
      );
  }
  const cached = await page.evaluate(async () => {
    const response = await caches.match('/offline.html');
    return (
      response && {
        csp: response.headers.get('Content-Security-Policy'),
        html: await response.text(),
      }
    );
  });
  assert.equal(cached?.csp, csp, 'PWA cached shell retains artifact CSP');
  assert.match(cached.html, /オフラインです/);
  // Confirm CSP really enforces, not merely declares a report-only policy.
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.fixtureInjected = true';
    document.head.append(script);
    const remote = document.createElement('script');
    remote.src = 'https://blocked.example.net/injected.js';
    document.head.append(remote);
  });
  await page.waitForFunction(() => window.fixtureCsp.length >= 2);
  assert.equal(await page.evaluate(() => window.fixtureInjected), undefined);
  assert.equal(external.includes('blocked.example.net'), false);
  // Check effective connect-src against exact known hosts, using a synthetic
  // path intercepted by Playwright. No vendor or external service is contacted.
  const ga4Connections = [
    'www.google-analytics.com',
    'region1.google-analytics.com',
    'analytics.google.com',
    'www.googletagmanager.com',
  ];
  const allowed = ['cloudflareinsights.com', ...(ga ? ga4Connections : [])];
  const denied = [
    'other.analytics.google.com',
    'other.google-analytics.com',
    'www.google.com',
    'blocked.example.net',
    ...(ga ? [] : ga4Connections),
  ];
  for (const [host, permit] of [
    ...allowed.map((h) => [h, true]),
    ...denied.map((h) => [h, false]),
  ]) {
    const before = external.length;
    const ok = await page.evaluate(async (hostname) => {
      try {
        return (
          await fetch('https://' + hostname + '/__csp_fixture_connect', {
            credentials: 'omit',
            redirect: 'error',
          })
        ).ok;
      } catch {
        return false;
      }
    }, host);
    assert.equal(ok, permit, host + ' connect-src');
    assert.equal(external.slice(before).includes(host), permit, host + ' intercept');
  }
  console.log(
    'Static headers: runtime routes, actual CSP hashes, browser/PWA and synthetic analytics passed',
  );
  await context.close();
} finally {
  await browser?.close();
  await mf.dispose();
}
