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
  assert.equal(result.status, 'retry_or_failed');
  assert.equal(requests, 0);
  assert.equal(failures.length, 1);
  assert.equal(failures[0][1], 'unsupported');
  assert.equal(failures[0][2], false);
});
