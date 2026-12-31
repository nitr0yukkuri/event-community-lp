import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkLocalFixture } from './local-site-api-fixture.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';
import {
  checkResponse,
  comparisonBudget,
  comparisonPlan,
  diagnosticMetrics,
  fingerprint,
  localUrl,
  trend,
} from './native-site-comparison-contract.mjs';

const fixture = { eventSlug: 'event-aaaaaaaa-1111-4444-8888-bbbbbbbbbbbb', rows: 100 };
const routes = siteApiRoutes(fixture.eventSlug);
const route = (name) => routes.find((r) => r[0] === name);
const response = (body, status = 200, type = 'application/json') => ({
  body,
  status,
  contentType: type,
  bytes: Buffer.byteLength(body),
});

test('the shared official 16 routes have a bounded local-only ABBA comparison plan', () => {
  assert.deepEqual(
    routes.map((r) => r[0]),
    [
      'summary',
      'members',
      'list',
      'tag',
      'keyword',
      'combined',
      'deadline',
      'page',
      'no_match',
      'detail_api',
      'list_html',
      'category_html',
      'detail_html',
      'rss',
      'calendar',
      'sitemap',
    ],
  );
  assert.throws(() => siteApiRoutes('bad slug'));
  for (const r of routes) assert.equal(localUrl(r[1]).origin, 'http://127.0.0.1:8788');
  for (const url of [
    'https://example.org/',
    '//example.org/a',
    'http://127.0.0.1:9000/',
    'http://user@127.0.0.1:8788/',
  ])
    assert.throws(() => localUrl(url));
  assert.deepEqual(comparisonPlan.order, ['bridge', 'native', 'native', 'bridge']);
  assert.deepEqual(comparisonPlan.stages, [20, 40]);
  assert.equal(comparisonPlan.thinkMs, 1000);
  assert.equal(comparisonBudget(fixture.eventSlug), 816);
});

test('fixture parity normalizes only the varying member timestamp, and checks bytes and content', () => {
  const a = response(
    JSON.stringify({ count: 120, updatedAt: '2026-12-31T00:00:00.000Z', stale: false }),
  );
  const b = response(
    JSON.stringify({ count: 120, updatedAt: '2026-12-31T00:00:01.000Z', stale: false }),
  );
  assert.deepEqual(
    fingerprint(route('members'), a, fixture),
    fingerprint(route('members'), b, fixture),
  );
  assert.throws(() => fingerprint(route('members'), response(a.body, 503), fixture));
  assert.throws(() =>
    fingerprint(route('members'), response(a.body.replace('120', '121')), fixture),
  );
  const x = response(JSON.stringify({ slug: fixture.eventSlug, name: 'synthetic' }));
  const y = response(x.body.replace('synthetic', 'different'));
  assert.notDeepEqual(
    fingerprint(route('detail_api'), x, fixture),
    fingerprint(route('detail_api'), y, fixture),
  );
  assert.throws(() => fingerprint(route('detail_api'), response('{"slug":"wrong"}'), fixture));
  assert.equal(
    checkResponse(route('summary'), '{"counts":{"total":100},"latest":[{},{},{}]}', 200, fixture),
    true,
  );
  assert.equal(
    checkResponse(route('summary'), '{"counts":{"total":99},"latest":[{},{},{}]}', 200, fixture),
    false,
  );
  assert.equal(
    checkResponse(
      route('no_match'),
      '{"events":[{"slug":"unexpected"}],"page":1,"hasNext":false}',
      200,
      fixture,
    ),
    false,
  );
});

test('diagnostic metadata distinguishes absent/partial samples from zero and preserves latency denominators', () => {
  const absent = diagnosticMetrics({});
  assert.equal(absent.dbRowsReadKnown, null);
  assert.equal(absent.dbMetadataComplete, null);
  const complete = diagnosticMetrics({
    'x-perf-db-rows-read': '0',
    'x-perf-db-duration-ms': '0',
    'x-perf-db-calls': '0',
    'x-perf-db-metadata-complete': 'true',
  });
  assert.equal(complete.dbRowsReadKnown, 0);
  assert.equal(complete.dbMetadataComplete, true);
  const partial = diagnosticMetrics({
    'x-perf-db-rows-read': '5',
    'x-perf-db-metadata-complete': 'false',
    'x-perf-bridge-processing-ms': '',
  });
  assert.equal(partial.dbRowsReadKnown, 5);
  assert.equal(partial.dbMetadataComplete, false);
  assert.equal(partial.bridgeMs, null);
  assert.deepEqual(trend([1, 2, 5000, null]), { n: 3, p50: 2, p95: 5000, p99: 5000, max: 5000 });
});

test('only a marked synthetic temporary fixture can be reopened', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'event-site-api-k6-'));
  try {
    await assert.rejects(checkLocalFixture(root));
    await writeFile(
      join(root, 'synthetic-site-fixture.json'),
      JSON.stringify({ kind: 'synthetic-site-fixture-v1', ...fixture }),
    );
    assert.equal((await checkLocalFixture(root)).eventSlug, fixture.eventSlug);
    await assert.rejects(checkLocalFixture('/not-a-fixture'));
    await writeFile(
      join(root, 'synthetic-site-fixture.json'),
      JSON.stringify({ kind: 'synthetic-site-fixture-v1', ...fixture, rows: 10000 }),
    );
    await assert.rejects(checkLocalFixture(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
