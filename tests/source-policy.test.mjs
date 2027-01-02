import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOfficial, SourceError } from '../shared/sources/official.mjs';
import { processOne } from '../shared/discovery/extract.mjs';

test('generic fetch never requests connpass hosts even when explicitly allowlisted', async () => {
  let calls = 0;
  for (const raw of [
    'https://connpass.com/event/123/',
    'https://group.connpass.com/event/123/',
    'https://CONNPASS.COM./event/123/',
  ]) {
    const policy = JSON.stringify([{ origin: new URL(raw).origin, pathPrefix: '/event/' }]);
    await assert.rejects(
      fetchOfficial(raw, policy, async () => {
        calls++;
        return new Response('unexpected');
      }),
      (e) => e instanceof SourceError && e.code === 'unsupported' && !e.retryable,
    );
  }
  assert.equal(calls, 0);
});

test('similarly named non-connpass hosts remain subject to normal source rules', async () => {
  const raw = 'https://notconnpass.com/event/123/';
  const policy = JSON.stringify([{ origin: 'https://notconnpass.com', pathPrefix: '/event/' }]);
  let calls = 0;
  const value = await fetchOfficial(raw, policy, async () => {
    calls++;
    return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
  });
  assert.equal(calls, 1);
  assert.equal(value.url, raw);
});

test('discovery records unsupported without retrying or issuing a request', async () => {
  const url = 'https://group.connpass.com/event/123/';
  const policy = JSON.stringify([{ origin: new URL(url).origin, pathPrefix: '/event/' }]);
  const job = { canonical_url: url },
    failures = [];
  let requests = 0;
  const service = {
    claim: async () => job,
    reserveHost: async () => true,
    fail: async (...args) => {
      failures.push(args);
      return true;
    },
  };
  const result = await processOne(service, {
    policy,
    request: async () => {
      requests++;
      throw Error('unexpected network');
    },
  });
  assert.equal(result.status, 'failed');
  assert.equal(requests, 0);
  assert.equal(failures.length, 1);
  assert.equal(failures[0][1], 'unsupported');
  assert.equal(failures[0][2], false);
});

test('approved source prefix does not authorize private or ambiguous decoded routes', async () => {
  const origin = 'https://events.example.net';
  const policy = JSON.stringify([{ origin, pathPrefix: '/events/' }]);
  let calls = 0;
  const request = async () => {
    calls++;
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  };
  for (const path of [
    '/events/private/item',
    '/events/%70rivate/item',
    '/events/%2570rivate/item',
    '/events/event;token=secret',
    '/events/event%3Btoken%3Dsecret',
    '/events/%2Fprivate',
    '/events/%5Cprivate',
    '/events/%00x',
    '/events/%FF',
    '/events/%2efoo',
    '/events/%252fprivate',
    '/events/credential/item',
    '/events/%61ccess_token/secretValue',
    '/events/%61pi_key/secretValue',
    '/events/share_token/secretValue',
    '/events/API-KEY/secretValue',
    '/events/item?token=secret',
    '/events/item?lang=ja',
  ]) {
    await assert.rejects(
      fetchOfficial(origin + path, policy, request),
      (error) =>
        error instanceof SourceError && error.code === 'invalid_source' && !error.retryable,
      path,
    );
  }
  assert.equal(calls, 0);
  for (const path of [
    '/events/%E6%97%A5%E6%9C%AC',
    '/events/%31',
    '/events/public%20event',
    '/events/code/2027',
    '/events/key/sig',
  ]) {
    const url = origin + path;
    assert.equal((await fetchOfficial(url, policy, request)).url, url);
  }
  assert.equal(calls, 5);
});

test('approved source fetch keeps redirects manual and never requests a private redirect target', async () => {
  const origin = 'https://events.example.net';
  const policy = JSON.stringify([{ origin, pathPrefix: '/events/' }]);
  const requests = [];
  await assert.rejects(
    fetchOfficial(origin + '/events/public', policy, async (url, options) => {
      requests.push([url, options.redirect]);
      return new Response(null, {
        status: 302,
        headers: { Location: origin + '/events/%70rivate/item' },
      });
    }),
    (error) => error instanceof SourceError && error.code === 'unsupported' && !error.retryable,
  );
  assert.deepEqual(requests, [[origin + '/events/public', 'manual']]);
});

test('a previously admitted unsafe source becomes non-retryable without an outbound request', async () => {
  const origin = 'https://events.example.net';
  const policy = JSON.stringify([{ origin, pathPrefix: '/events/' }]);
  const job = { canonical_url: origin + '/events/%70rivate/item' };
  const failures = [];
  let requests = 0;
  const service = {
    claim: async () => job,
    reserveHost: async () => true,
    fail: async (...args) => {
      failures.push(args);
      return true;
    },
  };
  assert.equal(
    (
      await processOne(service, {
        policy,
        request: async () => {
          requests++;
          throw Error('unexpected network');
        },
      })
    ).status,
    'retry_or_failed',
  );
  assert.equal(requests, 0);
  assert.deepEqual(failures, [[job, 'invalid_source', false, 0]]);
});
