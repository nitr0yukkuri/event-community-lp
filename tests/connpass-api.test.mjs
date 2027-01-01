import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ConnpassApiError,
  canonicalConnpassEventUrl,
  connpassSearchUrl,
  fetchConnpassEvents,
} from '../shared/sources/connpass-api.mjs';
import { pollConnpass } from '../workers/discovery/connpass.mjs';

test('Connpass API event URLs accept official group subdomains only', () => {
  assert.equal(
    canonicalConnpassEventUrl('https://go-meetup.connpass.com/event/123'),
    'https://go-meetup.connpass.com/event/123/',
  );
  assert.equal(canonicalConnpassEventUrl('https://example.com/event/123/'), null);
  assert.throws(
    () => canonicalConnpassEventUrl('https://go-meetup.connpass.com/profile/123/'),
    (error) => error.code === 'invalid_event_url',
  );
});

test('Connpass search requires one bounded keyword or event ID list', () => {
  const keyword = connpassSearchUrl({ keyword: 'Go & Rust' });
  assert.equal(keyword.origin, 'https://connpass.com');
  assert.equal(keyword.pathname, '/api/v2/events/');
  assert.equal(keyword.searchParams.get('keyword'), 'Go & Rust');
  assert.equal(keyword.searchParams.get('count'), '100');
  const ids = connpassSearchUrl({ eventIds: '123,456' });
  assert.equal(ids.searchParams.get('event_id'), '123,456');
  assert.throws(
    () => connpassSearchUrl(),
    (error) => error.code === 'invalid_target',
  );
  assert.throws(
    () => connpassSearchUrl({ keyword: 'Go', eventIds: '123' }),
    (error) => error.code === 'invalid_target',
  );
});

test('Connpass request keeps the key in a header and returns bounded event data', async () => {
  let calls = 0;
  const response = await fetchConnpassEvents({
    apiKey: 'test-only-key',
    keyword: 'Go',
    request: async (url, init) => {
      calls++;
      assert.equal(url.href, 'https://connpass.com/api/v2/events/?keyword=Go&start=1&count=100');
      assert.equal(init.headers['X-API-Key'], 'test-only-key');
      assert.equal(init.redirect, 'error');
      return new Response(
        JSON.stringify({
          events: [{ url: 'https://connpass.com/event/123/', title: 'Go Meetup' }],
          results_available: 1,
          results_returned: 1,
        }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    },
  });
  assert.equal(calls, 1);
  assert.equal(response.events[0].title, 'Go Meetup');
  assert.equal(response.resultsAvailable, 1);
  assert.equal(response.resultsReturned, 1);
});

test('Connpass 429 is returned without an in-request retry', async () => {
  let calls = 0;
  await assert.rejects(
    fetchConnpassEvents({
      apiKey: 'test-only-key',
      eventIds: '123',
      request: async () => {
        calls++;
        return new Response('', { status: 429, headers: { 'Retry-After': '120' } });
      },
    }),
    (error) =>
      error instanceof ConnpassApiError &&
      error.code === 'rate_limited' &&
      error.retryAfterMs === 120000,
  );
  assert.equal(calls, 1);
});

test('unavailable Connpass failures expose only safe transport or 5xx diagnostics', async () => {
  const service = {
    providerRequestDue: async () => ({ due: true }),
    sharedConnpassEventIds: async () => ['123'],
    reserveProviderRequest: async () => ({ reserved: true }),
    deferProviderRequest: async () => assert.fail('unavailable failures are not deferred here'),
  };
  const env = {
    CONNPASS_API_ENABLED: 'true',
    CONNPASS_API_KEY: 'test-only-key',
  };

  const transport = await pollConnpass(service, env, {
    request: async () => {
      throw new Error('request carried test-only-key');
    },
  });
  assert.deepEqual(transport, { status: 'unavailable', diagnostic: 'transport' });
  assert.equal(JSON.stringify(transport).includes('test-only-key'), false);

  const timeout = await pollConnpass(service, env, {
    request: async () => {
      const error = new Error('test-only timeout detail');
      error.name = 'TimeoutError';
      throw error;
    },
  });
  assert.deepEqual(timeout, { status: 'unavailable', diagnostic: 'timeout' });
  assert.equal(JSON.stringify(timeout).includes('test-only timeout detail'), false);

  const fetchTypeError = await pollConnpass(service, env, {
    request: async () => {
      throw new TypeError('test-only fetch detail');
    },
  });
  assert.deepEqual(fetchTypeError, { status: 'unavailable', diagnostic: 'fetch_type_error' });
  assert.equal(JSON.stringify(fetchTypeError).includes('test-only fetch detail'), false);

  const upstream = await pollConnpass(service, env, {
    request: async () => new Response('private upstream body', { status: 503 }),
  });
  assert.deepEqual(upstream, { status: 'unavailable', diagnostic: 'http_503' });
  assert.equal(JSON.stringify(upstream).includes('private upstream body'), false);
});

test('scheduled poll requests only shared Connpass event IDs and stores review candidates', async () => {
  const saved = [];
  const reconciled = [];
  let reservations = 0;
  const service = {
    providerRequestDue: async () => ({ due: true }),
    sharedConnpassEventIds: async () => ['123'],
    markConnpassRetry: async (ids) => reconciled.push(...ids),
    reserveProviderRequest: async () => {
      reservations++;
      return { reserved: true };
    },
    importReviewCandidates: async (items) => {
      saved.push(...items);
      return { imported: items.length };
    },
    deferProviderRequest: async () => assert.fail('unexpected provider defer'),
  };
  const result = await pollConnpass(
    service,
    {
      CONNPASS_API_ENABLED: 'true',
      CONNPASS_API_KEY: 'test-only-key',
    },
    {
      clock: () => Date.UTC(2026, 11, 23),
      request: async (url) => {
        assert.equal(url.searchParams.get('event_id'), '123');
        assert.equal(url.searchParams.has('keyword'), false);
        return new Response(
          JSON.stringify({
            events: [
              {
                url: 'https://go-meetup.connpass.com/event/123/',
                title: 'Go Meetup',
                group: { title: 'Go Group' },
                started_at: '2027-01-20T19:00:00+09:00',
                place: 'Osaka',
                catch: 'A public event summary',
                owner_nickname: 'not-retained',
                accepted: 123,
              },
              {
                url: 'https://go-meetup.connpass.com/event/456/',
                title: 'Not a shared event',
              },
            ],
            results_available: 2,
            results_returned: 2,
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      },
    },
  );
  assert.equal(result.status, 'imported');
  assert.equal(result.skipped, 1);
  assert.equal(reservations, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].candidate.fields.name, 'Go Meetup');
  assert.equal(saved[0].candidate.fields.venue_name, 'Osaka');
  assert.equal(saved[0].candidate.fields.organizer, 'Go Group');
  assert.equal(saved[0].candidate.requiresReview, true);
  assert.deepEqual(reconciled, ['123']);
  assert.equal(JSON.stringify(saved).includes('not-retained'), false);
  assert.equal(JSON.stringify(saved).includes('accepted'), false);
});

test('disabled or empty shared URL poll sends no request and reserves no quota', async () => {
  const service = {
    providerRequestDue: async () => ({ due: true }),
    sharedConnpassEventIds: async () => [],
    reserveProviderRequest: async () => assert.fail('empty target must not reserve'),
    importReviewCandidates: async () => assert.fail('empty target must not import'),
    deferProviderRequest: async () => assert.fail('empty target must not defer'),
  };
  assert.equal((await pollConnpass(service, { CONNPASS_API_ENABLED: 'false' })).status, 'disabled');
  assert.equal(
    (
      await pollConnpass(service, {
        CONNPASS_API_ENABLED: 'true',
        CONNPASS_API_KEY: 'test-only-key',
      })
    ).status,
    'no_shared_urls',
  );
});
test('scheduled poll defers requested IDs absent from the API response', async () => {
  const retried = [];
  const service = {
    providerRequestDue: async () => ({ due: true }),
    sharedConnpassEventIds: async () => ['123'],
    reserveProviderRequest: async () => ({ reserved: true }),
    importReviewCandidates: async (items) => ({ imported: items.length }),
    markConnpassRetry: async (ids) => retried.push(...ids),
    deferProviderRequest: async () => assert.fail('unexpected provider defer'),
  };
  const result = await pollConnpass(
    service,
    {
      CONNPASS_API_ENABLED: 'true',
      CONNPASS_API_KEY: 'test-only-key',
    },
    {
      clock: () => Date.UTC(2026, 11, 23),
      request: async () =>
        new Response(JSON.stringify({ events: [], results_available: 0, results_returned: 0 }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    },
  );
  assert.equal(result.status, 'partial');
  assert.equal(result.missing, 1);
  assert.deepEqual(retried, ['123']);
});

test('a deferred advisory quota skips target lookup, reservation, and network', async () => {
  const env = { CONNPASS_API_ENABLED: 'true', CONNPASS_API_KEY: 'synthetic' };
  let lookups = 0;
  const service = {
    providerRequestDue: async (provider, quota) => {
      assert.equal(provider, 'connpass');
      assert.deepEqual(quota, { intervalMs: 3600000, dailyLimit: 24 });
      lookups++;
      return { due: false, reason: 'interval' };
    },
    sharedConnpassEventIds: async () => assert.fail('deferred must not search targets'),
    reserveProviderRequest: async () => assert.fail('deferred must not reserve'),
  };
  const request = () => assert.fail('deferred must not reach provider');
  assert.deepEqual(await pollConnpass(service, env, { request }), {
    status: 'deferred',
    reason: 'interval',
  });
  assert.equal(lookups, 1);
  assert.equal(
    (await pollConnpass(service, { ...env, CONNPASS_API_ENABLED: 'false' }, { request })).status,
    'disabled',
  );
  assert.equal(
    (await pollConnpass(service, { ...env, CONNPASS_API_KEY: '' }, { request })).status,
    'unconfigured',
  );
  assert.equal(lookups, 1);
  service.providerRequestDue = async () => {
    throw Error('not available');
  };
  assert.deepEqual(await pollConnpass(service, env, { request }), {
    status: 'quota_lookup_failed',
  });
});

test('an available advisory read never substitutes for the atomic reservation', async () => {
  const calls = [];
  const service = {
    providerRequestDue: async () => {
      calls.push('advisory');
      return { due: true };
    },
    sharedConnpassEventIds: async () => {
      calls.push('targets');
      return ['123'];
    },
    reserveProviderRequest: async () => {
      calls.push('atomic');
      return { reserved: false, reason: 'daily_limit' };
    },
  };
  assert.deepEqual(
    await pollConnpass(
      service,
      { CONNPASS_API_ENABLED: 'true', CONNPASS_API_KEY: 'synthetic' },
      {
        request: () => assert.fail('lost quota race must not contact provider'),
      },
    ),
    { status: 'deferred', reason: 'daily_limit' },
  );
  assert.deepEqual(calls, ['advisory', 'targets', 'atomic']);
});
