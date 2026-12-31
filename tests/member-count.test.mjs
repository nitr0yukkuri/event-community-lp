import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, readSnapshot, KEY, STALE_MS } from '../shared/member-snapshot.mjs';
import memberWorker, { refresh } from '../workers/member-count/index.mjs';
import { memberSnapshotResponse } from '../shared/site/member-response.mjs';
import { handleSite } from '../workers/site/index.mjs';
import { onRequestGet } from '../functions/api/members.js';
const now = Date.parse('2026-12-09T10:00:00Z');
test('snapshot validation and staleness', () => {
  for (const n of [-1, 1.2, NaN, undefined, '160']) assert.throws(() => snapshot(n, now));
  const v = snapshot(160, now);
  assert.deepEqual(readSnapshot(v, now), { ...v, stale: false });
  assert.equal(readSnapshot(v, now + STALE_MS + 1).stale, true);
  assert.equal(readSnapshot(v, now - 60001), null);
});
test('refresh writes aggregate snapshot only', async () => {
  let saved;
  const env = {
    DISCORD_INVITE_CODE: 'test-code',
    MEMBERS_KV: {
      put: async (k, v) => {
        saved = [k, JSON.parse(v)];
      },
    },
  };
  await refresh(
    env,
    async (url) => {
      assert.equal(url, 'https://discord.com/api/v10/invites/test-code?with_counts=true');
      return Response.json({ approximate_member_count: 160, other: 'not persisted' });
    },
    () => now,
  );
  assert.deepEqual(saved, [KEY, snapshot(160, now)]);
});
test('invalid response or 429 does not overwrite previous snapshot', async () => {
  let writes = 0;
  const env = {
    DISCORD_INVITE_CODE: 'test-code',
    MEMBERS_KV: {
      put: async () => {
        writes++;
      },
    },
  };
  await assert.rejects(refresh(env, async () => new Response('', { status: 429 })));
  await assert.rejects(
    refresh(env, async () => Response.json({ approximate_member_count: 'bad' })),
  );
  assert.equal(writes, 0);
});
test('missing config prevents upstream request', async () => {
  await assert.rejects(refresh({}, async () => assert.fail('unexpected request')));
});
test('Pages endpoint returns unavailable on no binding or missing data', async () => {
  for (const env of [{}, { MEMBERS_KV: { get: async () => null } }])
    assert.equal((await onRequestGet({ env })).status, 503);
});
test('Pages endpoint serves last valid snapshot with timestamp', async () => {
  const v = snapshot(160);
  const response = await onRequestGet({
    env: {
      MEMBERS_KV: {
        get: async (k, format) => {
          assert.equal(k, KEY);
          assert.equal(format, 'json');
          return v;
        },
      },
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...v, stale: false });
});

test('missing KV write binding prevents any Discord request', async () => {
  let calls = 0;
  for (const MEMBERS_KV of [undefined, {}, { put: null }]) {
    await assert.rejects(
      refresh({ DISCORD_INVITE_CODE: 'test-code', MEMBERS_KV }, async () => {
        calls++;
        return Response.json({ approximate_member_count: 160 });
      }),
    );
  }
  assert.equal(calls, 0);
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
        DISCORD_INVITE_CODE: 'test-code',
        MEMBERS_KV: { put: async () => assert.fail('must not write') },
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

test('Discord transport, HTTP, JSON and KV failures keep the last successfully written snapshot', async () => {
  const stored = JSON.stringify(snapshot(160, now));
  let attemptedWrites = 0;
  const env = {
    DISCORD_INVITE_CODE: 'test-code',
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
    async () => Response.json({ approximate_member_count: 161 }),
  ]) {
    await assert.rejects(refresh(env, mock, () => now + 1000));
    assert.equal(stored, JSON.stringify(snapshot(160, now)));
  }
  assert.equal(attemptedWrites, 1);
  const dateNow = Date.now;
  try {
    Date.now = () => now + STALE_MS + 1;
    const response = await onRequestGet({ env });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...snapshot(160, now), stale: true });
    env.MEMBERS_KV.get = async () => {
      throw Error('private KV exception');
    };
    const unavailable = await onRequestGet({ env });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await unavailable.json(), { error: 'snapshot unavailable' });
  } finally {
    Date.now = dateNow;
  }
});
