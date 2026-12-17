import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWeb } from '../workers/web/index.mjs';
import { createReadMetrics } from '../workers/web/metrics.mjs';
const req = (path, method = 'GET') => new Request('https://example.net' + path, { method });
const env = {
  ASSETS: { fetch: async () => new Response('static') },
  CATALOG_ENABLED: 'false',
  PUBLIC_INDEXABLE: 'false',
};
test('web adapter preserves assets and disabled catalog', async () => {
  assert.equal(await (await handleWeb(req('/'), env)).text(), 'static');
  assert.equal((await handleWeb(req('/api/events'), env)).status, 404);
  assert.equal((await handleWeb(req('/events/'), env)).status, 404);
  assert.equal(await (await handleWeb(req('/sitemap.xml'), env)).text(), 'static');
  assert.equal((await handleWeb(req('/api/events', 'POST'), env)).status, 405);
  const head = await handleWeb(req('/api/events', 'HEAD'), env);
  assert.equal(head.status, 404);
  assert.equal(await head.text(), '');
});
test('metrics omit URL and search terms, member failure remains 503', async () => {
  const logs = [];
  const response = await handleWeb(
    req('/api/members?secret=hidden'),
    { ...env, PERF_METRICS: 'true' },
    (x) => logs.push(JSON.parse(x)),
  );
  assert.equal(response.status, 503);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].route, 'members');
  assert.ok(!JSON.stringify(logs).includes('hidden'));
});
test('read wrapper preserves data and reports incomplete metadata', async () => {
  const trace = createReadMetrics();
  const db = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async all() {
          return { results: [{ id: 1 }], meta: { rows_read: 3, duration: 2 } };
        },
        async first() {
          return { id: 1 };
        },
      };
    },
    withSession() {
      return this;
    },
  };
  const d = trace.wrap(db).withSession('first-primary');
  assert.deepEqual((await d.prepare('SQL').bind('secret').all()).results, [{ id: 1 }]);
  assert.deepEqual(await d.prepare('SQL').first(), { id: 1 });
  assert.equal(trace.metrics.db_calls, 2);
  assert.equal(trace.metrics.db_rows_read, 3);
  assert.equal(trace.metrics.db_metadata_complete, false);
});
