import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleCommunityShare } from '../workers/community-ingress/index.mjs';

const token = 'x'.repeat(43);
const origin = 'https://share.example.net';
const body = { guild_id: '123456789012345678', channel_id: '123456789012345679', url: 'https://events.example.net/event' };
const env = () => ({
  SHARE_ENABLED: 'true', SHARE_ORIGIN: origin, SHARE_GUILD_ID: body.guild_id,
  SHARE_CHANNEL_IDS: body.channel_id, SHARE_TOKEN: token,
  SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
  SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
  EVENTS_DB: { prepare() { throw Error('database unavailable'); } },
});
const post = (data = JSON.stringify(body), headers = {}) => new Request(origin + '/share', {
  method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers }, body: data,
});

test('ingress fails closed when rate limiting or the database is unavailable', async () => {
  assert.equal((await handleCommunityShare(post(), { ...env(), SHARE_RATE_LIMIT: undefined })).status, 503);
  assert.equal((await handleCommunityShare(post(), { ...env(), SHARE_RATE_LIMIT: { limit: async () => { throw Error('unavailable'); } } })).status, 503);
  assert.equal((await handleCommunityShare(post(), { ...env(), SHARE_RATE_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  const response = await handleCommunityShare(post(), env());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'unavailable' });
});

test('ingress rejects malformed, oversized and private message payloads before database access', async () => {
  assert.equal((await handleCommunityShare(post('{'), env())).status, 400);
  assert.equal((await handleCommunityShare(post('x'.repeat(4097)), env())).status, 413);
  assert.equal((await handleCommunityShare(post(JSON.stringify({ ...body, message: 'private' })), env())).status, 403);
  assert.equal((await handleCommunityShare(post(JSON.stringify(body), { Origin: origin }), env())).status, 403);
  assert.equal((await handleCommunityShare(post(JSON.stringify(body), { Authorization: 'Bearer ' + 'y'.repeat(43) }), env())).status, 401);
});

