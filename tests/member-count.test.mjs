import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, readSnapshot, KEY, STALE_MS } from '../shared/member-snapshot.mjs';
import { refresh } from '../workers/member-count/index.mjs';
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
