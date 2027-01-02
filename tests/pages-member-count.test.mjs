import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet } from '../functions/api/members.js';
import { handleSite } from '../workers/site/index.mjs';
import { snapshot, STALE_MS, KEY } from '../shared/member-snapshot.mjs';

const now = Date.parse('2027-01-02T02:00:00Z');
const endpoint = 'https://event-community-lp.tsaba.workers.dev/api/members';
const policy = 'public, max-age=60, s-maxage=300';
const valid = { ...snapshot(297, now), stale: false };
const response = (data = valid, headers = {}) =>
  Response.json(data, { headers: { 'Cache-Control': policy, ...headers } });

function fixture(t, fn) {
  t.mock.method(Date, 'now', () => now);
  const upstream = t.mock.method(globalThis, 'fetch', fn);
  return upstream.mock;
}

async function unavailable(result) {
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await result.json(), { error: 'snapshot unavailable' });
}

test('Pages entry point has no KV and reads exactly one fixed public GET without incoming data', async (t) => {
  let reads = 0;
  const upstream = fixture(t, async (url, options) => {
    assert.equal(url, endpoint);
    assert.deepEqual(Object.keys(options).sort(), ['headers', 'method', 'redirect', 'signal']);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    // Exercise the actual Site Worker /api/members boundary, not a new store.
    return handleSite(new Request(url), {
      MEMBERS_KV: {
        get: async (key, format) => {
          reads++;
          assert.equal(key, KEY);
          assert.equal(format, 'json');
          return snapshot(297, now);
        },
      },
    });
  });
  const result = await onRequestGet({
    request: new Request('https://techsaba.pages.dev/api/members?url=http://127.0.0.1&x=private', {
      headers: {
        Authorization: 'Bearer private',
        Cookie: 'private=value',
        'CF-Connecting-IP': '192.0.2.1',
        'X-Forwarded-For': '192.0.2.1',
      },
    }),
    env: {
      // Even an accidentally configured Pages binding must not be used.
      get MEMBERS_KV() {
        throw Error('no Pages KV read or write');
      },
    },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), valid);
  assert.equal(result.headers.get('Cache-Control'), policy);
  assert.equal(result.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(upstream.callCount(), 1);
  assert.equal(reads, 1);
});

test('stale aggregate remains dated, upstream ages cannot extend the cache lifetime', async (t) => {
  const value = { ...snapshot(287, now - STALE_MS - 1000), stale: true };
  const upstream = fixture(t, async () =>
    response(value, { Age: '27', 'Set-Cookie': 'never-forward=1', 'X-Private': 'hidden' }),
  );
  const result = await onRequestGet({ env: {} });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), value);
  assert.equal(result.headers.get('Cache-Control'), 'public, max-age=33, s-maxage=273');
  assert.equal(result.headers.get('Set-Cookie'), null);
  assert.equal(result.headers.get('X-Private'), null);
  assert.equal(upstream.callCount(), 1);
});

test('freshness expires at the shared cutoff including transit delay', async (t) => {
  let value = { ...snapshot(297, now - STALE_MS + 2500), stale: false };
  const upstream = fixture(t, async () => response(value));
  const near = await onRequestGet({});
  assert.deepEqual(await near.json(), value);
  assert.equal(near.headers.get('Cache-Control'), 'public, max-age=2, s-maxage=2');
  value = { ...snapshot(297, now - STALE_MS), stale: false };
  const boundary = await onRequestGet({});
  assert.equal((await boundary.json()).stale, false);
  assert.equal(boundary.headers.get('Cache-Control'), 'public, max-age=0, s-maxage=0');
  value = { ...snapshot(297, now - STALE_MS - 1), stale: false };
  const crossed = await onRequestGet({});
  assert.equal((await crossed.json()).stale, true);
  assert.equal(upstream.callCount(), 3);
});

test('cache is never broadened if upstream policy is unknown, and TTLs never exceed contract', async (t) => {
  let headers;
  const upstream = fixture(t, async () => response(valid, headers));
  for (const [h, expected] of [
    [{ 'Cache-Control': 'no-store' }, 'no-store'],
    [{ 'Cache-Control': 'private, max-age=60, s-maxage=300' }, 'no-store'],
    [{ Age: '-1' }, 'no-store'],
    [{ Age: 'not-a-number' }, 'no-store'],
    [{ 'Cache-Control': 'public, max-age=600, s-maxage=3000' }, policy],
    [
      { 'Cache-Control': 'public, max-age=1, s-maxage=3', Age: '2' },
      'public, max-age=0, s-maxage=1',
    ],
  ]) {
    headers = h;
    const result = await onRequestGet({});
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('Cache-Control'), expected);
  }
  assert.equal(upstream.callCount(), 6);
});

test('transport, redirect, HTTP, invalid media, invalid JSON, invalid contract all fail closed once', async (t) => {
  let mock;
  const upstream = fixture(t, async () => mock());
  const mocks = [
    () => {
      throw Error('private upstream failure');
    },
    () => Response.redirect('https://example.net/'),
    () => new Response('private', { status: 429 }),
    () => new Response('private', { status: 503 }),
    () => new Response(JSON.stringify(valid), { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('not-json', { headers: { 'Content-Type': 'application/json' } }),
    () => response(null),
    () => response([]),
    () => response({ ...valid, count: '297' }),
    () => response({ ...valid, count: -1 }),
    () => response({ ...valid, count: 100000001 }),
    () => response({ ...valid, count: 1.5 }),
    () => response({ ...valid, updatedAt: 'bad-date' }),
    () => response({ ...valid, updatedAt: '2027-01-02' }),
    () => response({ ...snapshot(297, now + 60001), stale: false }),
    () => response({ ...valid, stale: 'false' }),
    () => response({ count: 297, updatedAt: valid.updatedAt }),
    () => response({ ...valid, user: 'private' }),
    () => response(valid, { 'Content-Length': '1025' }),
    () => response({ secret: 'a'.repeat(2048), ...valid }),
  ];
  for (const fn of mocks) {
    mock = fn;
    await unavailable(await onRequestGet({}));
  }
  assert.equal(upstream.callCount(), mocks.length);
});

test('body size is enforced on streamed bytes as well as declared Content-Length', async (t) => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(513));
      controller.enqueue(new Uint8Array(512));
    },
    cancel() {
      cancelled = true;
    },
  });
  fixture(t, async () => new Response(stream, { headers: { 'Content-Type': 'application/json' } }));
  await unavailable(await onRequestGet({}));
  assert.equal(cancelled, true);
});

test('single deadline aborts a slow fetch and a stalled body, returning sanitized failure', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let mode = 'headers',
    signal,
    cancelled = false;
  const stream = new ReadableStream({
    cancel() {
      cancelled = true;
    },
  });
  const upstream = fixture(t, async (_url, init) => {
    signal = init.signal;
    if (mode === 'headers') return new Promise(() => {});
    return new Response(stream, { headers: { 'Content-Type': 'application/json' } });
  });
  const slow = onRequestGet({});
  t.mock.timers.tick(3000);
  await unavailable(await slow);
  assert.equal(signal.aborted, true);

  mode = 'body';
  const stuck = onRequestGet({});
  // Allow the upstream fetch to resolve and the stream reader to start.
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(3000);
  await unavailable(await stuck);
  assert.equal(signal.aborted, true);
  assert.equal(cancelled, true);
  assert.equal(upstream.callCount(), 2);
});
