import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { siteConfigFromEnv, sitemapXml } from '../shared/site/seo.mjs';
import { categoryRoutes } from '../shared/site/routes.mjs';
import {
  catalogReadClass,
  relayCatalogRead,
  guardCatalogRead,
} from '../shared/site/catalog-release-read.mjs';
import site from '../workers/site/index.mjs';

const origin = 'https://catalog.example.net';
const enabled = { CATALOG_ENABLED: 'true', PUBLIC_SITE_URL: origin };
const request = (path, method = 'GET', headers = {}) =>
  new Request(origin + path, { method, headers });
const interactive = [
  '/events',
  '/events/event-00000000-0000-0000-0000-000000000000/',
  '/api/events',
  '/api/events/event-00000000-0000-0000-0000-000000000000',
  ...Object.keys(categoryRoutes),
];
const bulk = [
  '/api/events/summary',
  '/events.xml',
  '/events.ics',
  '/sitemap.xml',
  '/scholarships/report',
];
test('every canonical catalog read, including HEAD and trailing slash, uses a fixed class', () => {
  for (const [paths, kind] of [
    [interactive, 'interactive'],
    [bulk, 'bulk'],
  ])
    for (const path of paths)
      for (const method of ['GET', 'HEAD'])
        for (const suffix of ['', '/', '?q=Go'])
          assert.equal(catalogReadClass(request(path + suffix, method)), kind);
  for (const path of ['/', '/api/members', '/about/', '/guides/', '/events/ai/', '/api/nope'])
    assert.equal(catalogReadClass(request(path)), null);
  assert.equal(catalogReadClass(request('/events/', 'POST')), null);
});

test('enabled Pages relays only the original canonical path/query/method, no private headers', async () => {
  for (const method of ['GET', 'HEAD']) {
    let calls = 0;
    const incoming = request('/api/events?window=2&q=Go', method, {
      Authorization: 'fixture',
      Cookie: 'fixture',
      'CF-Connecting-IP': '192.0.2.1',
      'X-Forwarded-For': '192.0.2.1',
      'X-Custom': 'private',
    });
    const result = await relayCatalogRead({
      request: incoming,
      env: {
        ...enabled,
        CATALOG_SITE: {
          fetch: async (relayed) => {
            calls++;
            assert.equal(relayed.url, incoming.url);
            assert.equal(relayed.method, method);
            assert.equal(relayed.redirect, 'manual');
            assert.deepEqual([...relayed.headers], []);
            return new Response(method === 'HEAD' ? null : '{}', {
              headers: { 'Cache-Control': 'no-store' },
            });
          },
        },
      },
      next: () => assert.fail('direct Pages fallback'),
    });
    assert.equal(result.status, 200);
    assert.equal(calls, 1);
    assert.equal(await result.text(), method === 'HEAD' ? '' : '{}');
  }
});

test('relay rejects alternate hosts, missing or throwing binding without a direct DB fallback', async () => {
  const never = () => assert.fail('fallback');
  const binding = {
    fetch: async () => {
      throw Error('fixture');
    },
  };
  for (const env of [enabled, { ...enabled, CATALOG_SITE: binding }]) {
    const result = await relayCatalogRead({ request: request('/events/'), env, next: never });
    assert.equal(result.status, 503);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
  }
  const alias = await relayCatalogRead({
    request: new Request('https://preview.example.net/api/events', {
      headers: { 'X-Forwarded-Host': 'catalog.example.net' },
    }),
    env: { ...enabled, CATALOG_SITE: { fetch: never } },
    next: never,
  });
  assert.equal(alias.status, 404);
});

test('rate denials, errors, missing limiter and alias never reach renderer or D1', async () => {
  const never = () => assert.fail('D1/renderer called');
  const cases = [
    [undefined, 503],
    [{ limit: async () => ({ success: false }) }, 429],
    [{ limit: async () => ({}) }, 503],
    [
      {
        limit: async () => {
          throw Error('fixture');
        },
      },
      503,
    ],
  ];
  for (const [binding, status] of cases)
    for (const [path, expected] of [
      ['/api/events', 'interactive'],
      ['/sitemap.xml', 'bulk'],
    ])
      for (const method of ['GET', 'HEAD']) {
        const env = {
          ...enabled,
          get EVENTS_DB() {
            return never();
          },
          CATALOG_RATE_LIMIT: binding,
          CATALOG_BULK_RATE_LIMIT: binding,
        };
        const result = await site.fetch(request(path, method), env);
        assert.equal(result.status, status);
        assert.equal(result.headers.get('Cache-Control'), 'no-store');
        assert.equal(result.headers.get('Retry-After'), status === 429 ? '60' : null);
        if (method === 'HEAD') assert.equal(await result.text(), '');
        let called = false;
        if (binding) {
          const result = await guardCatalogRead(
            request(path, method),
            {
              ...enabled,
              CATALOG_RATE_LIMIT: {
                limit: async (input) => {
                  assert.deepEqual(input, { key: expected });
                  called = true;
                  return binding.limit();
                },
              },
              CATALOG_BULK_RATE_LIMIT: {
                limit: async (input) => {
                  assert.deepEqual(input, { key: expected });
                  called = true;
                  return binding.limit();
                },
              },
            },
            never,
          );
          assert.equal(result.status, status);
          assert.ok(called);
        }
      }
  const alias = await site.fetch(
    new Request('https://workers.example.net/api/events', {
      headers: { 'X-Forwarded-Host': 'catalog.example.net' },
    }),
    {
      ...enabled,
      get EVENTS_DB() {
        return never();
      },
      CATALOG_RATE_LIMIT: { limit: never },
    },
  );
  assert.equal(alias.status, 404);
});

test('disabled catalog and noncatalog static/member routes preserve old handler behavior', async () => {
  for (const [env, path] of [
    [{}, '/events'],
    [{ CATALOG_ENABLED: 'false' }, '/sitemap.xml'],
    [enabled, '/api/members'],
    [enabled, '/'],
  ]) {
    let called = 0;
    const next = async () => {
      called++;
      return new Response('old');
    };
    assert.equal(
      await (await relayCatalogRead({ request: request(path), env, next })).text(),
      'old',
    );
    assert.equal(await (await guardCatalogRead(request(path), env, next)).text(), 'old');
    assert.equal(called, 2);
  }
});

test('the production Pages route manifest includes every catalog class and leaves static home alone', () => {
  const routes = JSON.parse(
    readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'),
  );
  const matches = (path, route) =>
    route.endsWith('/*') ? path.startsWith(route.slice(0, -1)) : path === route;
  const isIncluded = (path) =>
    routes.include.some((route) => matches(path, route)) &&
    !routes.exclude.some((route) => matches(path, route));
  for (const path of [...interactive, ...bulk]) {
    const exact = path.replace(/\/+$/, '');
    assert.ok(isIncluded(exact), exact);
  }
  assert.equal(isIncluded('/'), false);
  assert.equal(isIncluded('/about/'), false);
  assert.equal(isIncluded('/api/members'), true);
});

test('successful noindex catalog sitemap preserves exact static build home/about only', async () => {
  const env = {
    ...enabled,
    PUBLIC_INDEXABLE: 'true',
    PUBLIC_DISCORD_INVITE_CODE: 'fixture-invite',
  };
  const staticXml = sitemapXml(siteConfigFromEnv(env));
  assert.ok(staticXml.includes(origin + '/</loc>'));
  assert.ok(staticXml.includes(origin + '/about/</loc>'));
  assert.ok(!staticXml.includes('/events/'));
  const resultFor = (method, status, robots, assetBody, assetStatus = 200) => {
    let assetCalls = 0;
    return relayCatalogRead({
      request: request('/sitemap.xml?ignored=fixture', method, { Cookie: 'fixture' }),
      env: {
        ...env,
        CATALOG_SITE: {
          fetch: async () =>
            new Response(method === 'HEAD' ? null : 'root', {
              status,
              headers: {
                'Content-Type': 'application/xml; charset=utf-8',
                ...(robots ? { 'X-Robots-Tag': robots } : {}),
              },
            }),
        },
        ASSETS: {
          fetch: async (req) => {
            assetCalls++;
            assert.equal(req.url, origin + '/sitemap.xml');
            assert.deepEqual([...req.headers], []);
            return new Response(assetBody, {
              status: assetStatus,
              headers: { 'Content-Type': 'application/xml; charset=utf-8' },
            });
          },
        },
      },
      next: () => assert.fail('direct fallback'),
    }).then(async (response) => ({
      status: response.status,
      body: await response.text(),
      calls: assetCalls,
      robots: response.headers.get('X-Robots-Tag'),
    }));
  };
  for (const method of ['GET', 'HEAD']) {
    const good = await resultFor(method, 200, 'noindex, follow', staticXml);
    assert.equal(good.status, 200);
    assert.equal(good.body, method === 'GET' ? staticXml : '');
    assert.equal(good.robots, null);
    assert.equal(good.calls, 1);
    for (const status of [404, 429, 503]) {
      const rejected = await resultFor(method, status, 'noindex, follow', staticXml);
      assert.equal(rejected.status, status);
      assert.equal(rejected.calls, 0);
    }
    const stale = await resultFor(
      method,
      200,
      'noindex, follow',
      staticXml.replace('/about/', '/events/private/'),
    );
    assert.equal(stale.robots, 'noindex, follow');
    assert.equal(stale.body, method === 'GET' ? 'root' : '');
    const indexed = await resultFor(method, 200, null, staticXml);
    assert.equal(indexed.calls, 0);
  }
});

test('root checked-in release config is fail-closed with its exact canonical origin and separate rate classes', () => {
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(config.vars.CATALOG_ENABLED, 'false');
  assert.equal(config.vars.NATURAL_SEARCH_ENABLED, 'false');
  assert.equal(config.vars.PUBLIC_INDEXABLE, 'false');
  assert.equal(config.vars.PUBLIC_SITE_URL, 'https://techsaba.pages.dev/');
  const interactive = config.ratelimits.find((rule) => rule.name === 'CATALOG_RATE_LIMIT');
  const bulk = config.ratelimits.find((rule) => rule.name === 'CATALOG_BULK_RATE_LIMIT');
  assert.deepEqual(interactive.simple, { limit: 30, period: 60 });
  assert.deepEqual(bulk.simple, { limit: 5, period: 60 });
  assert.notEqual(interactive.namespace_id, bulk.namespace_id);
});
