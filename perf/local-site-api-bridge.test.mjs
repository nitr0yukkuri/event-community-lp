import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalSiteBridge } from './local-site-api-bridge.mjs';
import { bridgeSample } from './bridge-sample.mjs';

const text = 'イベント';
const fixture = {
  duration_ms: 5,
  db_duration_ms: 2,
  db_calls: 1,
  db_rows_read: 10,
  db_metadata_complete: true,
};

async function invoke({ envFlag, header, hasRecord = true, clockValues = [] }) {
  let reads = 0;
  let clockCalls = 0;
  let envMetrics;
  const headers = new Map();
  const outgoing = {
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    end(body) {
      this.body = body;
    },
  };
  const handler = createLocalSiteBridge({
    workerEnv: { PUBLIC_SITE_URL: 'https://community.example.net/', PERF_METRICS: envFlag },
    now: () => {
      const v = clockValues[clockCalls++];
      assert.ok(Number.isFinite(v), 'unexpected timing read');
      return v;
    },
    handleWeb: async (request, env, log) => {
      assert.equal(request.url, 'https://community.example.net/api/events');
      envMetrics = env.PERF_METRICS;
      log(hasRecord ? JSON.stringify(fixture) : 'invalid record');
      const r = new Response(text, { status: 200, headers: { 'Content-Type': 'text/html' } });
      return {
        status: r.status,
        headers: r.headers,
        arrayBuffer: () => {
          reads++;
          return r.arrayBuffer();
        },
      };
    },
  });
  await handler(
    {
      url: '/api/events',
      headers: header === undefined ? {} : { 'x-perf-metrics': header },
    },
    outgoing,
  );
  return { reads, clockCalls, envMetrics, headers, outgoing };
}

test('normal capacity requests do not read the added bridge clock or add bridge diagnostics, even with server opt-in', async () => {
  for (const [envFlag, header] of [
    ['true', undefined],
    ['true', 'false'],
    ['false', 'true'],
    ['', 'true'],
  ]) {
    const r = await invoke({ envFlag, header });
    assert.equal(r.outgoing.statusCode, 200);
    assert.equal(r.outgoing.body.toString(), text);
    assert.equal(r.reads, 1);
    assert.equal(r.clockCalls, 0);
    assert.equal(r.envMetrics, '');
    assert.deepEqual([...r.headers.keys()], ['content-type']);
  }
});

test('explicit diagnostics measure bridge and body time once and count UTF-8 bytes exactly', async () => {
  const r = await invoke({ envFlag: 'true', header: 'true', clockValues: [100, 110, 113, 121] });
  assert.equal(r.outgoing.statusCode, 200);
  assert.equal(r.outgoing.body.toString(), text);
  assert.equal(r.reads, 1);
  assert.equal(r.clockCalls, 4);
  assert.equal(r.envMetrics, 'true');
  assert.equal(r.headers.get('x-perf-bridge-processing-ms'), '21');
  assert.equal(r.headers.get('x-perf-bridge-body-read-ms'), '3');
  assert.equal(r.headers.get('x-perf-response-bytes'), String(Buffer.byteLength(text)));
  assert.equal(r.headers.get('x-perf-worker-duration-ms'), '5');
  assert.equal(r.headers.get('x-perf-db-duration-ms'), '2');
});

test('an absent Worker measurement never appears as valid bridge or D1 metrics', async () => {
  const r = await invoke({
    envFlag: 'true',
    header: 'true',
    hasRecord: false,
    clockValues: [100, 110, 113],
  });
  assert.equal(r.outgoing.statusCode, 200);
  assert.equal(r.reads, 1);
  assert.deepEqual([...r.headers.keys()], ['content-type']);
});

test('only a complete, nonnegative and ordered bridge sample contributes to all diagnostic trends', () => {
  const headers = {
    'X-Perf-Bridge-Processing-Ms': '21',
    'X-Perf-Bridge-Body-Read-Ms': '3',
    'X-Perf-Response-Bytes': '12',
  };
  assert.deepEqual(bridgeSample(headers), { processingMs: 21, bodyReadMs: 3, responseBytes: 12 });
  for (const x of [
    undefined,
    {},
    { ...headers, 'X-Perf-Bridge-Body-Read-Ms': '' },
    { ...headers, 'X-Perf-Response-Bytes': '-1' },
    { ...headers, 'X-Perf-Response-Bytes': '1.5' },
    { ...headers, 'X-Perf-Bridge-Processing-Ms': '1' },
    { ...headers, 'X-Perf-Bridge-Body-Read-Ms': 'NaN' },
    { ...headers, 'X-Perf-Bridge-Processing-Ms': 'Infinity' },
  ])
    assert.equal(bridgeSample(x), null);
  assert.deepEqual(
    bridgeSample({
      'X-Perf-Bridge-Processing-Ms': '0',
      'X-Perf-Bridge-Body-Read-Ms': '0',
      'X-Perf-Response-Bytes': '0',
    }),
    { processingMs: 0, bodyReadMs: 0, responseBytes: 0 },
  );
});
