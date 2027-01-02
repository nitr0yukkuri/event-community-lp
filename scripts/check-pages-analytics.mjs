// Run the actual compiled Pages route and bundled Site Worker in local workerd.
// All IDs, event facts, and hostnames are synthetic. No browser evaluates tags,
// no outbound fetches or production bindings are available.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname, resolve } from 'node:path';
import { rm } from 'node:fs/promises';
import { siteConfigFromEnv, sitemapXml } from '../shared/site/seo.mjs';
import { occurrenceAction } from '../shared/catalog/occurrence-grants.mjs';
import { createLocalFixture } from '../perf/local-site-api-fixture.mjs';
import {
  LOCAL_D1_ID,
  SITE_FIXTURE_ORIGIN,
  SYNTHETIC_SITE_VARS,
} from '../perf/site-fixture-bindings.mjs';

const require = createRequire(import.meta.url);
const paths = [dirname(require.resolve('wrangler'))];
const { Miniflare, convertV4MiniflareOptions } = require(require.resolve('miniflare', { paths }));
const { build } = require(require.resolve('esbuild', { paths }));

const GA4 = 'G-FIXTURE123';
const CF = 'fixture-cf-token';
// Only local dispatchFetch sees these virtual routing hosts. The production
// origin check remains enabled; direct getWorker RPC intentionally rejects
// caller-supplied Origin headers at Miniflare's internal proxy.
const POST_ORIGINS = ['https://pages-analytics.example.net', 'https://site-analytics.example.net'];
const baseCsp =
  "default-src 'none'; script-src 'self'; worker-src 'self'; manifest-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const expectedCsp = (ga4, cf) => {
  let value = baseCsp;
  if (ga4)
    value = value
      .replace("script-src 'self'", "script-src 'self' https://www.googletagmanager.com")
      .replace(
        "img-src 'self'",
        "img-src 'self' https://www.google-analytics.com https://region1.google-analytics.com",
      );
  if (cf)
    value = value.replace('; worker-src', ' https://static.cloudflareinsights.com; worker-src');
  return ga4 || cf
    ? value +
        "; connect-src 'self'" +
        (ga4
          ? ' https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com'
          : '') +
        (cf ? ' https://cloudflareinsights.com' : '')
    : value;
};
const urls = [
  ['/events/', 200],
  ['/events/kansai/', 200],
  ['/events/online/', 200],
  ['/conferences/', 200],
  ['/hackathons/', 200],
  ['/meetups/', 200],
  ['/scholarships/', 200],
  ['/scholarships/report/', 200],
  ['/events/ai/', 200],
  ['/events/event-00000000-0000-0000-0000-000000000000/', 404],
];
const variants = [
  { name: 'default', vars: {}, ga4: false, cf: false },
  { name: 'id-only', vars: { GA4_MEASUREMENT_ID: GA4 }, ga4: false, cf: false },
  {
    name: 'invalid',
    vars: {
      GA4_PRIVACY_ACK: 'true',
      GA4_MEASUREMENT_ID: 'invalid',
      CF_WEB_ANALYTICS_TOKEN: 'bad token',
    },
    ga4: false,
    cf: false,
  },
  {
    name: 'ga4',
    vars: { GA4_PRIVACY_ACK: 'true', GA4_MEASUREMENT_ID: GA4 },
    ga4: true,
    cf: false,
  },
  {
    name: 'cf-only',
    vars: { GA4_MEASUREMENT_ID: GA4, CF_WEB_ANALYTICS_TOKEN: CF },
    ga4: false,
    cf: true,
  },
  {
    name: 'both',
    vars: { GA4_PRIVACY_ACK: 'true', GA4_MEASUREMENT_ID: GA4, CF_WEB_ANALYTICS_TOKEN: CF },
    ga4: true,
    cf: true,
  },
];
const responseHeaders = (response) =>
  [
    'Content-Type',
    'Cache-Control',
    'Content-Security-Policy',
    'Referrer-Policy',
    'X-Content-Type-Options',
    'X-Robots-Tag',
  ].map((name) => [name, response.headers.get(name)]);
function assertTags(body, ga4, cf) {
  assert.equal((body.match(/src="\/site-analytics\.js"/g) ?? []).length, Number(ga4 || cf));
  assert.equal(body.includes('data-ga4-id="' + GA4 + '"'), ga4);
  assert.equal(body.includes('data-cf-token="' + CF + '"'), cf);
}
export async function checkPagesAnalytics(pagesScript) {
  const fixture = await createLocalFixture(40, { country: 'JP' });
  let proxy = fixture.proxy;
  let outboundAttempts = 0;
  try {
    await proxy.dispose();
    proxy = undefined;
    const bundled = await build({
      entryPoints: [resolve('workers/site/index.mjs')],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      write: false,
      logLevel: 'error',
    });
    const detail = '/events/' + fixture.eventSlug + '/';
    const list = '/events/';
    const rootScript = bundled.outputFiles[0].text;
    let requests = 0;
    for (const variant of variants) {
      const { ga4, cf, name } = variant;
      const worker = (workerName, script, postOrigin) => ({
        name: workerName,
        routes: [postOrigin + '/*'],
        modules: true,
        script,
        compatibilityDate: '2026-12-10',
        d1Databases: workerName === 'pages' ? {} : { EVENTS_DB: LOCAL_D1_ID },
        ...(workerName === 'pages'
          ? {}
          : {
              ratelimits: {
                CATALOG_RATE_LIMIT: { namespace_id: '73015', simple: { limit: 200, period: 60 } },
                CATALOG_BULK_RATE_LIMIT: {
                  namespace_id: '73016',
                  simple: { limit: 200, period: 60 },
                },
              },
            }),
        bindings: {
          ...SYNTHETIC_SITE_VARS,
          NATURAL_SEARCH_ENABLED: 'true',
          SCHOLARSHIP_REPORT_ENABLED: 'true',
          LLM_INTENT_ENABLED: 'false',
          ...variant.vars,
        },
        serviceBindings: {
          ...(workerName === 'pages' ? { CATALOG_SITE: 'event-community-discovery' } : {}),
          ASSETS: async () => new Response('Synthetic static asset', { status: 200 }),
        },
        outboundService: async () => {
          outboundAttempts++;
          throw Error('unexpected outbound request');
        },
      });
      const mf = new Miniflare(
        convertV4MiniflareOptions({
          host: '127.0.0.1',
          port: 0,
          workers: [
            worker('pages', pagesScript, POST_ORIGINS[0]),
            worker('event-community-discovery', rootScript, POST_ORIGINS[1]),
          ],
          telemetry: { enabled: false },
          logRequests: false,
          resourcePersistencePath: join(fixture.persist, 'v3'),
        }),
      );
      try {
        assert.equal((await mf.ready).hostname, '127.0.0.1');
        const clients = [
          await mf.getWorker('pages'),
          await mf.getWorker('event-community-discovery'),
        ];
        const read = async (path, options) => {
          const results = await Promise.all(
            clients.map((client, index) =>
              options?.method === 'POST'
                ? mf.dispatchFetch(new URL(path, POST_ORIGINS[index]).href, {
                    ...options,
                    headers: { ...options.headers, Origin: POST_ORIGINS[index] },
                  })
                : client.fetch(new URL(path, SITE_FIXTURE_ORIGIN).href, options),
            ),
          );
          requests += results.length;
          assert.equal(results[0].status, results[1].status, name + ' ' + path);
          assert.deepEqual(
            responseHeaders(results[0]),
            responseHeaders(results[1]),
            name + ' ' + path,
          );
          const bodies = await Promise.all(results.map((response) => response.text()));
          return { status: results[0].status, headers: results[0].headers, bodies };
        };
        async function assertPage(path, status, options) {
          const result = await read(path, options);
          assert.equal(result.status, status, name + ' ' + path);
          assert.equal(result.headers.get('Cache-Control'), 'no-store');
          assert.equal(result.headers.get('Content-Security-Policy'), expectedCsp(ga4, cf));
          for (const body of result.bodies) assertTags(body, ga4, cf);
          // Report timestamps can differ by milliseconds. Other page content,
          // including canonical and noindex markup, must be identical.
          if (path !== '/scholarships/report/')
            assert.equal(result.bodies[0], result.bodies[1], path);
          return result;
        }
        const event = await assertPage(detail, 200);
        for (const body of event.bodies) {
          assert.match(body, /data-analytics-event="official-event"/);
          assert.ok(
            body.includes(
              'rel="canonical" href="' + new URL(detail, SITE_FIXTURE_ORIGIN).href + '"',
            ),
          );
        }
        assert.equal(event.headers.get('X-Robots-Tag'), null);
        const head = await read(detail, { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get('Cache-Control'), 'no-store');
        assert.equal(head.headers.get('Content-Security-Policy'), baseCsp);
        assert.deepEqual(head.bodies, ['', '']);
        const api = await read('/api/events/' + fixture.eventSlug);
        assert.equal(api.status, 200);
        assert.equal(api.headers.get('Cache-Control'), 'no-store');
        assert.equal(api.headers.get('Content-Security-Policy'), baseCsp);
        assert.equal(api.headers.get('X-Robots-Tag'), 'noindex, follow');
        assert.deepEqual(JSON.parse(api.bodies[0]), JSON.parse(api.bodies[1]));
        for (const body of api.bodies) assertTags(body, false, false);

        // Exercise every dynamic HTML adapter and the AI POST (without the
        // model) with both enabled. API/feed responses must remain untouched.
        if (name === 'both') {
          for (const [path, status] of urls) {
            const get = await assertPage(path, status);
            const head = await read(path, { method: 'HEAD' });
            assert.equal(head.status, status, path);
            assert.equal(head.headers.get('Cache-Control'), 'no-store', path);
            assert.equal(head.headers.get('Content-Security-Policy'), baseCsp, path);
            assert.equal(head.headers.get('X-Robots-Tag'), get.headers.get('X-Robots-Tag'), path);
            assert.deepEqual(head.bodies, ['', ''], path);
          }
          const post = {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: 'query=Go',
          };
          await assertPage('/events/ai/', 200, post);
          for (const path of [
            '/api/events',
            '/api/events/summary',
            '/events.xml',
            '/events.ics',
            '/sitemap.xml',
          ]) {
            const result = await read(path);
            assert.equal(result.status, 200, path);
            assert.equal(result.headers.get('Cache-Control'), 'no-store', path);
            for (const body of result.bodies) assertTags(body, false, false);
            const head = await read(path, { method: 'HEAD' });
            assert.equal(head.status, 200, path);
            assert.deepEqual(head.bodies, ['', ''], path);
          }
          const asset = await read('/');
          assert.equal(asset.status, 200);
          assert.deepEqual(asset.bodies, ['Synthetic static asset', 'Synthetic static asset']);
          for (const body of asset.bodies) assertTags(body, false, false);
          const catalog = await assertPage(list, 200);
          assert.ok(catalog.bodies[0].includes(fixture.eventSlug));
        }
        console.log('Pages/Worker analytics synthetic:', name, 'PASS');
      } finally {
        await mf.dispose();
      }
    }
    const base = {
      compatibilityDate: '2026-12-10',
      modules: true,
      bindings: SYNTHETIC_SITE_VARS,
      outboundService: async () => {
        outboundAttempts++;
        throw Error('unexpected outbound release test');
      },
      serviceBindings: {
        ASSETS: async () => new Response('Synthetic static asset'),
      },
    };
    const pagesWith = (name, binding) => ({
      ...base,
      name,
      script: pagesScript,
      // Even with an accidental local D1 binding, the enabled Pages entry
      // never falls back to direct reads.
      d1Databases: { EVENTS_DB: LOCAL_D1_ID },
      serviceBindings: { ...base.serviceBindings, ...(binding ? { CATALOG_SITE: binding } : {}) },
    });
    const rootWith = (name, limit, d1 = true) => ({
      ...base,
      name,
      script: rootScript,
      ...(d1 ? { d1Databases: { EVENTS_DB: LOCAL_D1_ID } } : {}),
      ...(limit
        ? {
            ratelimits: {
              CATALOG_RATE_LIMIT: {
                namespace_id: name === 'rate-root' ? '73017' : '73015',
                simple: { limit, period: 60 },
              },
              CATALOG_BULK_RATE_LIMIT: {
                namespace_id: name === 'rate-root' ? '73018' : '73016',
                simple: { limit, period: 60 },
              },
            },
          }
        : {}),
    });
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        host: '127.0.0.1',
        port: 0,
        workers: [
          pagesWith('release-pages', 'release-root'),
          rootWith('release-root', 200),
          pagesWith('missing-pages'),
          rootWith('missing-root'),
          pagesWith('rate-pages', 'rate-root'),
          rootWith('rate-root', 1, false),
          {
            ...pagesWith('noindex-pages', 'noindex-root'),
            serviceBindings: {
              CATALOG_SITE: 'noindex-root',
              ASSETS: async () =>
                new Response(sitemapXml(siteConfigFromEnv(SYNTHETIC_SITE_VARS)), {
                  headers: { 'Content-Type': 'application/xml; charset=utf-8' },
                }),
            },
          },
          {
            ...rootWith('noindex-root', 200),
            bindings: { ...SYNTHETIC_SITE_VARS, PUBLIC_INDEXABLE: 'false' },
          },
          {
            ...pagesWith('disabled-pages'),
            bindings: { ...SYNTHETIC_SITE_VARS, CATALOG_ENABLED: 'false' },
          },
          {
            ...rootWith('disabled-root'),
            bindings: { ...SYNTHETIC_SITE_VARS, CATALOG_ENABLED: 'false' },
          },
        ],
        telemetry: { enabled: false },
        logRequests: false,
        resourcePersistencePath: join(fixture.persist, 'v3'),
      }),
    );
    try {
      await mf.ready;
      const page = await mf.getWorker('release-pages');
      const missingPages = await mf.getWorker('missing-pages');
      const missingRoot = await mf.getWorker('missing-root');
      const direct = await mf.getWorker('release-root');
      const rate = await mf.getWorker('rate-pages');
      const get = (client, path, method = 'GET', origin = SITE_FIXTURE_ORIGIN) =>
        client.fetch(new URL(path, origin), {
          method,
          headers: { 'X-Forwarded-Host': new URL(SITE_FIXTURE_ORIGIN).host },
        });
      const noindex = await mf.getWorker('noindex-pages');
      const noindexRoot = await mf.getWorker('noindex-root');
      const staticXml = sitemapXml(siteConfigFromEnv(SYNTHETIC_SITE_VARS));
      assert.ok(!staticXml.includes('/events/'));
      for (const method of ['GET', 'HEAD']) {
        const staticSitemap = await get(noindex, '/sitemap.xml', method);
        assert.equal(staticSitemap.status, 200);
        assert.equal(staticSitemap.headers.get('X-Robots-Tag'), null);
        assert.equal(await staticSitemap.text(), method === 'GET' ? staticXml : '');
        const rootSitemap = await get(noindexRoot, '/sitemap.xml', method);
        assert.equal(rootSitemap.headers.get('X-Robots-Tag'), 'noindex, follow');
        assert.ok(!(await rootSitemap.text()).includes('<loc>'));
      }
      for (const client of [
        await mf.getWorker('disabled-pages'),
        await mf.getWorker('disabled-root'),
      ]) {
        assert.equal((await get(client, '/events/')).status, 404);
        assert.equal(await (await get(client, '/sitemap.xml')).text(), 'Synthetic static asset');
      }
      const paths = [
        '/api/events',
        '/api/events?window=1',
        '/events/',
        detail,
        '/api/events/' + fixture.eventSlug,
        '/events.xml',
        '/events.ics',
        '/sitemap.xml',
        '/conferences/',
        '/events/online/',
      ];
      for (const [method, path] of paths.flatMap((p) => [
        ['GET', p],
        ['HEAD', p],
      ])) {
        assert.equal((await get(page, path, method)).status, 200, path);
        assert.equal(
          (await get(missingPages, path, method)).status,
          503,
          'missing service: ' + path,
        );
        assert.equal(
          (await get(missingRoot, path, method)).status,
          503,
          'missing limiter: ' + path,
        );
        assert.equal(
          (await get(direct, path, method, 'https://alias.example.net')).status,
          404,
          'alias: ' + path,
        );
        assert.equal(
          (await get(page, path, method, 'https://preview.example.net')).status,
          404,
          'preview: ' + path,
        );
      }
      for (const alias of [
        '/api/%65vents',
        '/%65vents/',
        '/events%2f',
        '/api//events',
        '/API/EVENTS',
        '/EVENTS/',
      ]) {
        const result = await get(missingPages, alias);
        assert.notEqual(
          result.status,
          200,
          'encoded or repeated slash alias must not read D1: ' + alias,
        );
      }
      // Descriptive local comparison only; alternate order to reduce warmup
      // bias, no timing assertion or claim about production network latency.
      const latency = { direct: [], relayed: [] };
      for (let i = 0; i < 12; i++) {
        const pair = [
          ['direct', direct],
          ['relayed', page],
        ];
        if (i % 2) pair.reverse();
        for (const [name, client] of pair) {
          const start = performance.now();
          const response = await get(client, '/api/events?window=1');
          assert.equal(response.status, 200);
          await response.text();
          latency[name].push(performance.now() - start);
        }
      }
      const quantile = (values, p) =>
        Number([...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1].toFixed(2));
      console.log(
        'Local synthetic API latency (ms; not production):',
        JSON.stringify(
          Object.fromEntries(
            Object.entries(latency).map(([name, values]) => [
              name,
              {
                n: values.length,
                p50: quantile(values, 0.5),
                p95: quantile(values, 0.95),
              },
            ]),
          ),
        ),
      );
      const malformed = await get(rate, '/api/events?window=0');
      assert.equal(malformed.status, 400, 'first rate permit reaches input validation without D1');
      const denied = await get(rate, '/api/events');
      assert.equal(denied.status, 429, 'same class native rate limit precedes missing D1');
      assert.equal(denied.headers.get('Retry-After'), '60');
      assert.equal(denied.headers.get('Cache-Control'), 'no-store');
      // Exhausting interactive capacity doesn't spend a bulk permit, and
      // repeated bulk requests are independently protected.
      const bulk = await get(rate, '/sitemap.xml');
      assert.equal(bulk.status, 503); // admitted but no D1
      assert.equal((await get(rate, '/sitemap.xml')).status, 429);
      const db = await mf.getD1Database('EVENTS_DB', 'release-root');
      await occurrenceAction(
        db,
        { action: 'revoke', slug: fixture.eventSlug },
        {
          actorId: 'fixture-admin',
          operationId: 'release-read-revoke',
          capabilities: ['catalog:unpublish'],
        },
      );
      for (const [path, expected] of [
        [detail, 404],
        ['/api/events/' + fixture.eventSlug, 404],
        ['/events/', 200],
        ['/api/events?window=1', 200],
        ['/events.xml', 200],
        ['/events.ics', 200],
        ['/sitemap.xml', 200],
      ]) {
        const result = await get(page, path);
        assert.equal(result.status, expected, path);
        assert.ok(!(await result.text()).includes(fixture.eventSlug), 'no stale grant: ' + path);
      }
      console.log(
        'Compiled Pages -> Site service binding: GET/HEAD, canonical/alias, missing bindings, native 429, real D1 revoke PASS',
      );
    } finally {
      await mf.dispose();
    }
    assert.equal(outboundAttempts, 0, 'no analytics or other outbound requests');
    console.log('Pages/Worker analytics parity:', requests, 'local requests; no outbound requests');
  } finally {
    await proxy?.dispose();
    await rm(fixture.persist, { recursive: true, force: true });
  }
}
