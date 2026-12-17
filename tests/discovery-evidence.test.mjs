import test from 'node:test';
import assert from 'node:assert/strict';
import { processOne } from '../shared/discovery/extract.mjs';

const url = 'https://events.example.net/conference';
const policy = JSON.stringify([
  { origin: 'https://events.example.net', pathPrefix: '/conference' },
]);
const now = Date.parse('2026-12-13T00:00:00Z');
function harness() {
  let completed = null,
    failed = null;
  const service = {
    claim: async () => ({ canonical_url: url }),
    reserveHost: async () => true,
    complete: async (_job, result) => {
      completed = result;
      return true;
    },
    fail: async (_job, code) => {
      failed = code;
      return true;
    },
  };
  return {
    service,
    get completed() {
      return completed;
    },
    get failed() {
      return failed;
    },
  };
}
const request = (body) => async () =>
  new Response(body, { headers: { 'Content-Type': 'text/html' } });

test('provider evidence uses its actual method and field paths, including classification description', async () => {
  const h = harness();
  const adapter = {
    origin: 'https://events.example.net',
    method: 'html-meta',
    fieldPaths: { name: 'h1', start: 'meta.start', description: 'article.description' },
    parse: () => [
      {
        name: 'Synthetic conference',
        start: '2090-01-20T10:00+09:00',
        description: 'Kotlin meetup',
      },
    ],
  };
  const outcome = await processOne(h.service, {
    policy,
    request: request('<html></html>'),
    adapters: [adapter],
    clock: () => now,
  });
  assert.equal(outcome.status, 'review');
  const candidate = h.completed.candidates[0];
  assert.deepEqual(candidate.provenance, {
    url,
    method: 'html-meta',
    checked_at: '2026-12-13T00:00:00.000Z',
  });
  assert.deepEqual(candidate.field_sources.name, { url, method: 'html-meta', field: 'h1' });
  assert.deepEqual(candidate.field_sources.start, {
    url,
    method: 'html-meta',
    field: 'meta.start',
  });
  assert.deepEqual(candidate.field_sources.description, {
    url,
    method: 'html-meta',
    field: 'article.description',
  });
  assert.ok(candidate.classification.tags.includes('kotlin'));
  assert.equal(candidate.fields.end, undefined);
  assert.equal(candidate.requiresReview, true);
});

test('adapter output without complete bounded field evidence fails closed', async () => {
  for (const adapter of [
    { origin: 'https://events.example.net', parse: () => [{ name: 'Synthetic' }] },
    {
      origin: 'https://events.example.net',
      method: 'html-meta',
      fieldPaths: {},
      parse: () => [{ name: 'Synthetic' }],
    },
    {
      origin: 'https://events.example.net',
      method: 'html-meta',
      fieldPaths: { name: 'h1' },
      parse: () => [{ name: 'Synthetic', description: 'Kotlin' }],
    },
    {
      origin: 'https://events.example.net',
      method: 'html-meta',
      fieldPaths: { name: '<untrusted>' },
      parse: () => [{ name: 'Synthetic' }],
    },
  ]) {
    const h = harness();
    assert.equal(
      (
        await processOne(h.service, {
          policy,
          request: request('<html></html>'),
          adapters: [adapter],
          clock: () => now,
        })
      ).status,
      'failed',
    );
    assert.equal(h.failed, 'unsupported');
    assert.equal(h.completed, null);
  }
});

test('JSON-LD fallback retains field evidence without inventing missing facts', async () => {
  const h = harness();
  const html =
    '<script type="application/ld+json">{"@type":"Event","name":"Synthetic conference","description":"Go language","startDate":"2090-01-20T10:00+09:00"}</script>';
  assert.equal(
    (await processOne(h.service, { policy, request: request(html), clock: () => now })).status,
    'review',
  );
  const candidate = h.completed.candidates[0];
  assert.equal(candidate.provenance.method, 'json-ld');
  assert.deepEqual(candidate.field_sources.start, { url, method: 'json-ld', field: 'startDate' });
  assert.deepEqual(candidate.field_sources.description, {
    url,
    method: 'json-ld',
    field: 'description',
  });
  assert.equal(candidate.field_sources.offer_price, undefined);
  assert.equal(candidate.fields.offer_price, null);
});
