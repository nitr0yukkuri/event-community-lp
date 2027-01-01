import test from 'node:test';
import assert from 'node:assert/strict';
import { officialNavigationUrl } from '../shared/site/catalog/official-navigation.mjs';

const base = 'https://events.example.net/conference';
const tagged = (url) => officialNavigationUrl(url, JSON.stringify([url]));

test('only explicitly approved exact URLs receive outbound attribution', () => {
  assert.equal(tagged(base), base + '?utm_source=techsaba');
  assert.equal(officialNavigationUrl(base), base);
  assert.equal(officialNavigationUrl(base, '[]'), base);
  assert.equal(officialNavigationUrl(base, '{broken'), base);
  assert.equal(officialNavigationUrl(base, JSON.stringify([base, 5])), base);
  assert.equal(officialNavigationUrl(base + '/other', JSON.stringify([base])), base + '/other');
  assert.equal(
    officialNavigationUrl(
      base.replace('events.example.net', 'events.example.net.evil.org'),
      JSON.stringify([base]),
    ),
    base.replace('events.example.net', 'events.example.net.evil.org'),
  );
});

test('reviewed public query and anchor bytes are preserved', () => {
  const raw = base + '?id=123&lang=ja#details';
  assert.equal(tagged(raw), base + '?id=123&lang=ja&utm_source=techsaba#details');
  assert.equal(tagged(base + '#details'), base + '?utm_source=techsaba#details');
  assert.equal(tagged(base + '?id=%31'), base + '?id=%31&utm_source=techsaba');
  assert.equal(tagged(base + '/%31?id=%31'), base + '/%31?id=%31&utm_source=techsaba');
  assert.equal(tagged(tagged(base)), tagged(base));
});

test('existing attribution, unrecognized parameters, tokens and malformed URLs stay unchanged', () => {
  for (const raw of [
    base + '?utm_source=other',
    base + '?UTM_SOURCE=other',
    base + '?utm_medium=email',
    base + '?gclid=example',
    base + '?ref=example',
    base + '?token=secret',
    base + '?X-Amz-Signature=abc',
    base + '?id=1&id=2',
    base + '?id=1&&lang=ja',
    base + '?&id=1',
    base + '?id=1&',
    base + '?',
    base + '?&&',
    base + '?id=1;lang=ja',
    base + '?id=a%26b',
    base + '?id=',
    base + '?unexpected=1',
    base + '#token=secret',
    base + '#/route',
    'https://user:pw@events.example.net/conference',
    'http://events.example.net/conference',
    'https://127.0.0.1/conference',
    'https://discord.gg/invite',
    'https://events.example.net/private/event',
    'https://events.example.net/%70rivate/event',
    'https://events.example.net/%50RIVATE/event',
    'https://events.example.net/%2570rivate/event',
    'https://events.example.net/event;token=secret',
    'https://events.example.net/event%3Btoken%3Dsecret',
    'https://events.example.net/event%2Fprivate',
    'https://events.example.net/event%5Cprivate',
    'https://events.example.net/%61uth/event',
    'https://events.example.net/%73ession/event',
    'https://events.example.net/event%00',
    'https://events.example.net/event%ZZ',
    'javascript:alert(1)',
    '/conference',
    'not a URL',
    base + '/' + 'x'.repeat(1190),
  ])
    assert.equal(tagged(raw), raw, raw);
});
