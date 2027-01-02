import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCommunityShare } from '../workers/community-ingress/index.mjs';

const token = 'x'.repeat(43);
const origin = 'https://share.example.net';
const body = {
  guild_id: '123456789012345678',
  channel_id: '123456789012345679',
  url: 'https://events.example.net/event',
};
const env = () => ({
  SHARE_ENABLED: 'true',
  ACK_OPERATOR_ONLY_SHARING: 'true',
  SHARE_ORIGIN: origin,
  SHARE_GUILD_ID: body.guild_id,
  SHARE_CHANNEL_IDS: body.channel_id,
  SHARE_TOKEN: token,
  SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
  SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
  EVENTS_DB: {
    prepare() {
      throw Error('database unavailable');
    },
  },
});
const post = (data = JSON.stringify(body), headers = {}) =>
  new Request(origin + '/share', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    body: data,
  });

test('ingress fails closed when rate limiting or the database is unavailable', async () => {
  assert.equal(
    (await handleCommunityShare(post(), { ...env(), SHARE_RATE_LIMIT: undefined })).status,
    503,
  );
  assert.equal(
    (
      await handleCommunityShare(post(), {
        ...env(),
        SHARE_RATE_LIMIT: {
          limit: async () => {
            throw Error('unavailable');
          },
        },
      })
    ).status,
    503,
  );
  const limited = await handleCommunityShare(post(), {
    ...env(),
    SHARE_RATE_LIMIT: { limit: async () => ({ success: false }) },
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.equal(limited.headers.get('Cache-Control'), 'no-store');
  const response = await handleCommunityShare(post(), env());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'unavailable' });
});

test('ingress rejects malformed, oversized and private message payloads before database access', async () => {
  assert.equal((await handleCommunityShare(post('{'), env())).status, 400);
  assert.equal((await handleCommunityShare(post('x'.repeat(4097)), env())).status, 413);
  assert.equal(
    (await handleCommunityShare(post(JSON.stringify({ ...body, message: 'private' })), env()))
      .status,
    403,
  );
  assert.equal(
    (await handleCommunityShare(post(JSON.stringify(body), { Origin: origin }), env())).status,
    403,
  );
  assert.equal(
    (
      await handleCommunityShare(
        post(JSON.stringify(body), { Authorization: 'Bearer ' + 'y'.repeat(43) }),
        env(),
      )
    ).status,
    401,
  );
});

test('retry advice is returned only after authentication and only for a known limiter rejection', async () => {
  let calls = 0;
  const limitedEnv = {
    ...env(),
    SHARE_RATE_LIMIT: {
      limit: async () => {
        calls++;
        return { success: false };
      },
    },
  };
  const unauthorized = await handleCommunityShare(
    post(JSON.stringify(body), { Authorization: 'Bearer ' + 'y'.repeat(43) }),
    limitedEnv,
  );
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('Retry-After'), null);
  assert.equal(calls, 0);
  const unavailable = await handleCommunityShare(post(), {
    ...env(),
    SHARE_RATE_LIMIT: {
      limit: async () => {
        throw Error('unavailable');
      },
    },
  });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('Retry-After'), null);
});

test('approved source ingress rejects decoded private and ambiguous paths before database access', async () => {
  let databaseCalls = 0;
  const scopedEnv = {
    ...env(),
    SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/event/' }]),
    EVENTS_DB: {
      prepare() {
        databaseCalls++;
        throw Error('unexpected database access');
      },
      batch() {
        databaseCalls++;
        throw Error('unexpected database access');
      },
    },
  };
  for (const path of [
    '/event/%70rivate/item',
    '/event/event;token=secret',
    '/event/%2570rivate',
    '/event/%61ccess_token/secretValue',
    '/event/%61pi_key/secretValue',
    '/event/share_token/secretValue',
    '/event/API-KEY/secretValue',
  ]) {
    const response = await handleCommunityShare(
      post(JSON.stringify({ ...body, url: 'https://events.example.net' + path })),
      scopedEnv,
    );
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'unsupported official URL' });
  }
  assert.equal(databaseCalls, 0);
});
