import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, readSnapshot, KEY, STALE_MS } from '../shared/member-snapshot.mjs';
import memberWorker, { refresh } from '../workers/member-count/index.mjs';
import { memberSnapshotResponse } from '../shared/site/member-response.mjs';
import { handleSite } from '../workers/site/index.mjs';
const now = Date.parse('2026-12-09T10:00:00Z');
test('snapshot validation and staleness', () => {
  for (const n of [-1, 1.2, NaN, undefined, '160']) assert.throws(() => snapshot(n, now));
  const v = snapshot(160, now);
  assert.deepEqual(readSnapshot(v, now), { ...v, stale: false });
  assert.equal(readSnapshot(v, now + STALE_MS + 1).stale, true);
  assert.equal(readSnapshot(v, now - 60001), null);
});
const profile = (count = 160, at = '2026-12-09T10:00:00+00:00') => ({
  count,
  updatedAt: at,
  source: 'discord',
});
function memoryKV(initial = null) {
  let value = initial,
    writes = 0,
    reads = 0;
  return {
    get: async (k, format) => {
      assert.equal(k, KEY);
      assert.equal(format, 'json');
      reads++;
      return value;
    },
    put: async (k, v) => {
      assert.equal(k, KEY);
      writes++;
      value = JSON.parse(v);
    },
    state: () => ({ value, writes, reads }),
  };
}
test('refresh reads exactly the fixed public profile and stores actual source time', async () => {
  const MEMBERS_KV = memoryKV();
  let calls = 0;
  await refresh(
    { MEMBERS_KV },
    async (url, init) => {
      calls++;
      assert.equal(
        url,
        'https://raw.githubusercontent.com/nitr0yukkuri/nitr0yukkuri/main/assets/discord-community.json',
      );
      assert.equal(init.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.deepEqual(init.headers, { Accept: 'application/json, text/plain' });
      assert.ok(init.signal instanceof AbortSignal);
      return new Response(JSON.stringify(profile()), {
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      });
    },
    () => now + 30000,
  );
  assert.equal(calls, 1);
  assert.deepEqual(MEMBERS_KV.state(), { value: snapshot(160, now), writes: 1, reads: 1 });
  const response = await memberSnapshotResponse({ MEMBERS_KV });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).updatedAt, snapshot(160, now).updatedAt);
});

test('identical snapshots skip writes, older or same-time conflicting counts fail closed', async () => {
  const MEMBERS_KV = memoryKV(snapshot(160, now));
  const run = (body) =>
    refresh(
      { MEMBERS_KV },
      async () => Response.json(body),
      () => now + 60000,
    );
  await run(profile());
  await assert.rejects(run(profile(161)), /older or conflicting/);
  await assert.rejects(run(profile(159, '2026-12-09T09:59:59Z')), /older or conflicting/);
  assert.deepEqual(MEMBERS_KV.state(), { value: snapshot(160, now), writes: 0, reads: 3 });
  await run(profile(161, '2026-12-09T10:00:01Z'));
  assert.deepEqual(MEMBERS_KV.state(), { value: snapshot(161, now + 1000), writes: 1, reads: 4 });
});

test('KV read errors preserve stored state and prevent write', async () => {
  let writes = 0;
  await assert.rejects(
    refresh(
      {
        MEMBERS_KV: {
          get: async () => {
            throw Error('private read exception');
          },
          put: async () => {
            writes++;
          },
        },
      },
      async () => Response.json(profile()),
      () => now,
    ),
    /member snapshot read failed/,
  );
  assert.equal(writes, 0);
});
test('missing KV read or write binding prevents any upstream request', async () => {
  for (const MEMBERS_KV of [undefined, {}, { get: async () => null }, { put: async () => {} }])
    await assert.rejects(refresh({ MEMBERS_KV }, async () => assert.fail('unexpected request')));
});

test('profile identity, count, timestamps, body limit and redirect fail closed', async () => {
  const MEMBERS_KV = memoryKV(snapshot(160, now));
  const invalid = [
    { ...profile(), source: 'other' },
    { ...profile(), extra: true },
    profile(-1),
    profile(1.2),
    profile('160'),
    profile(100000001),
    profile(160, '2026-12-09T10:01:01Z'),
    profile(160, '2026-02-30T10:00:00Z'),
    profile(160, '2026-12-09T10:00:00+09:00'),
    profile(160, '2026-12-09'),
  ];
  for (const x of invalid)
    await assert.rejects(
      refresh(
        { MEMBERS_KV },
        async () => Response.json(x),
        () => now,
      ),
    );
  for (const mock of [
    async () => new Response('', { status: 429 }),
    async () =>
      new Response('', { status: 302, headers: { Location: 'https://example.invalid/' } }),
    async () => new Response('x'.repeat(1025), { headers: { 'Content-Type': 'text/plain' } }),
    async () => new Response('{}', { headers: { 'Content-Type': 'text/html' } }),
    async () => new Response('invalid-json', { headers: { 'Content-Type': 'application/json' } }),
    async () =>
      new Response('{', { headers: { 'Content-Type': 'text/plain', 'Content-Length': '1025' } }),
    async () => {
      throw Error('untrusted');
    },
  ])
    await assert.rejects(refresh({ MEMBERS_KV }, mock, () => now));
  assert.deepEqual(MEMBERS_KV.state(), { value: snapshot(160, now), writes: 0, reads: 0 });
});

test('Site response returns unavailable on no binding or missing data', async () => {
  for (const env of [{}, { MEMBERS_KV: { get: async () => null } }])
    assert.equal((await memberSnapshotResponse(env)).status, 503);
});
test('Site response serves last valid snapshot with timestamp', async () => {
  const v = snapshot(160);
  const response = await memberSnapshotResponse({
    MEMBERS_KV: {
      get: async (k, format) => {
        assert.equal(k, KEY);
        assert.equal(format, 'json');
        return v;
      },
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...v, stale: false });
});

test('scheduled fixture becomes the public Site API snapshot without changing its timestamp', async () => {
  const MEMBERS_KV = memoryKV();
  const env = { MEMBERS_KV };
  const oldFetch = globalThis.fetch,
    oldNow = Date.now;
  try {
    Date.now = () => now + STALE_MS + 1;
    let calls = 0,
      pending;
    globalThis.fetch = async (url) => {
      calls++;
      assert.match(url, /^https:\/\/raw\.githubusercontent\.com\//);
      return Response.json(profile());
    };
    await memberWorker.scheduled(null, env, {
      waitUntil: (promise) => {
        pending = promise;
      },
    });
    await pending;
    assert.equal(calls, 1);
    const response = await handleSite(new Request('https://site.example.net/api/members'), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...snapshot(160, now), stale: true });
    assert.equal((await memberWorker.fetch()).status, 404);
  } finally {
    globalThis.fetch = oldFetch;
    Date.now = oldNow;
  }
});

test('body deadline bounds a stalled successful response and preserves last good KV', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const MEMBERS_KV = memoryKV(snapshot(160, now));
  const pending = refresh(
    { MEMBERS_KV },
    async () =>
      new Response(new ReadableStream({ start() {} }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    () => now,
  );
  const rejection = assert.rejects(pending, /profile timeout/);
  // Allow the response promise to settle before firing the same overall deadline.
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(5000);
  await rejection;
  assert.deepEqual(MEMBERS_KV.state(), { value: snapshot(160, now), writes: 0, reads: 0 });
});

test('scheduled refresh never logs arbitrary upstream or storage exception text', async () => {
  const secret = 'UNTRUSTED_UPSTREAM_MESSAGE';
  const original = console.warn;
  const warnings = [];
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () => {
    throw Error(secret);
  };
  console.warn = (...args) => warnings.push(args);
  try {
    let pending;
    await memberWorker.scheduled(
      null,
      {
        MEMBERS_KV: { get: async () => null, put: async () => assert.fail('must not write') },
      },
      {
        waitUntil: (promise) => {
          pending = promise;
        },
      },
    );
    await pending;
    assert.equal(warnings.length, 1);
    assert.equal(JSON.stringify(warnings).includes(secret), false);
  } finally {
    globalThis.fetch = fetchOriginal;
    console.warn = original;
  }
});
test('fresh snapshot cache cannot outlive its freshness cutoff', async () => {
  const env = { MEMBERS_KV: { get: async () => snapshot(160, now) } };
  const dateNow = Date.now;
  try {
    Date.now = () => now + STALE_MS - 3000;
    const nearCutoff = await memberSnapshotResponse(env);
    assert.equal((await nearCutoff.json()).stale, false);
    assert.equal(nearCutoff.headers.get('Cache-Control'), 'public, max-age=3, s-maxage=3');
    const requestUrl = 'https://site.example.net/api/members';
    const site = await handleSite(new Request(requestUrl), env);
    assert.equal(site.status, 200);
    assert.deepEqual(await site.json(), { ...snapshot(160, now), stale: false });
    assert.equal(site.headers.get('Cache-Control'), nearCutoff.headers.get('Cache-Control'));
    const head = await handleSite(new Request(requestUrl, { method: 'HEAD' }), env);
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('Cache-Control'), nearCutoff.headers.get('Cache-Control'));
    assert.equal(await head.text(), '');

    Date.now = () => now + STALE_MS;
    const boundary = await memberSnapshotResponse(env);
    assert.equal((await boundary.json()).stale, false);
    assert.equal(boundary.headers.get('Cache-Control'), 'public, max-age=0, s-maxage=0');
    Date.now = () => now + STALE_MS + 1;
    const stale = await memberSnapshotResponse(env);
    assert.equal((await stale.json()).stale, true);
    assert.equal(stale.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=300');
  } finally {
    Date.now = dateNow;
  }
});

test('Profile transport, HTTP, JSON and KV failures keep the last successfully written snapshot', async () => {
  const stored = JSON.stringify(snapshot(160, now));
  let attemptedWrites = 0;
  const env = {
    MEMBERS_KV: {
      put: async () => {
        attemptedWrites++;
        throw Error('private KV exception');
      },
      get: async () => JSON.parse(stored),
    },
  };
  for (const mock of [
    async (_url, init) => {
      assert.ok(init.signal instanceof AbortSignal);
      throw new DOMException('timeout', 'TimeoutError');
    },
    async () => new Response('', { status: 404 }),
    async () => new Response('', { status: 429 }),
    async () => new Response('', { status: 500 }),
    async () => new Response('invalid-json'),
    async () => Response.json({}),
    async () => Response.json(profile(161, '2026-12-09T10:00:01Z')),
  ]) {
    await assert.rejects(refresh(env, mock, () => now + 1000));
    assert.equal(stored, JSON.stringify(snapshot(160, now)));
  }
  assert.equal(attemptedWrites, 1);
  const dateNow = Date.now;
  try {
    Date.now = () => now + STALE_MS + 1;
    const response = await memberSnapshotResponse(env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...snapshot(160, now), stale: true });
    env.MEMBERS_KV.get = async () => {
      throw Error('private KV exception');
    };
    const unavailable = await memberSnapshotResponse(env);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await unavailable.json(), { error: 'snapshot unavailable' });
  } finally {
    Date.now = dateNow;
  }
});
