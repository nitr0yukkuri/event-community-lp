import test from 'node:test';
import assert from 'node:assert/strict';
import { InputError, officialUrl, publicEvent, validateEvent } from '../shared/catalog/domain.mjs';
import { catalogAction } from '../workers/publisher/member-catalog.mjs';

const fixture = {
  name: 'Synthetic event',
  url: 'https://events.example.net/conference',
  start: '2090-01-20T10:00+09:00',
  category: 'meetup',
  format: 'online',
};
const slug = 'event-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

test('canonical URL length is validated before accepting every stored event URL', () => {
  const base = 'https://events.example.net/';
  const exactlyMax = base + 'a'.repeat(1200 - base.length);
  const expanded = base + 'あ'.repeat(150);
  assert.ok(expanded.length < 1200);
  assert.ok(new URL(expanded).href.length > 1200);
  assert.equal(officialUrl(exactlyMax), exactlyMax);
  assert.throws(() => officialUrl(expanded), InputError);
  assert.throws(() => validateEvent({ ...fixture, url: expanded }), InputError);
  assert.throws(
    () => validateEvent({ ...fixture, support: 'yes', support_url: expanded }),
    InputError,
  );
  assert.throws(
    () =>
      validateEvent({
        ...fixture,
        support: 'yes',
        scholarship_programs: [{ id: 'travel', name: 'Travel', url: expanded }],
      }),
    InputError,
  );
  const e = validateEvent({
    ...fixture,
    url: base + 'あ',
    support: 'yes',
    support_url: exactlyMax,
    scholarship_programs: [{ id: 'travel', name: 'Travel', url: base + '支援' }],
  });
  assert.deepEqual(validateEvent(e), e);
  assert.equal(publicEvent({ slug, payload: JSON.stringify(e) }).support_url, exactlyMax);
});

test('Discord catalog accepts valid astral event names and still rejects oversized names', async () => {
  const name = '🚀'.repeat(150);
  const event = validateEvent({ ...fixture, name });
  const action = catalogAction(
    { type: 2, data: { type: 1, name: 'events' } },
    { PUBLIC_SITE_URL: 'https://community.example.net/' },
  );
  const result = (name) =>
    action(async () =>
      Response.json({ page: 1, window: 1, events: [{ ...event, slug, name }], hasNext: false }),
    );
  const valid = await result(name);
  assert.equal(valid.embeds.length, 1);
  assert.ok(valid.embeds[0].fields[0].value.includes(name));
  const invalid = await result(name + '🚀');
  assert.deepEqual(invalid.embeds, []);
  assert.match(invalid.content, /時間をおいて/);
});
