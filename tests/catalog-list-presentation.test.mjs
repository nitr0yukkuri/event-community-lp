import test from 'node:test';
import assert from 'node:assert/strict';
import { approachingDeadline, card, listOrder } from '../shared/site/catalog/markup.mjs';
import { listPage, naturalSearchPage } from '../shared/site/catalog-web.mjs';
import { publicEvent, validateEvent } from '../shared/catalog/domain.mjs';

const day = 86400000;
const now = Date.parse('2027-01-01T00:00:00Z');
const date = (delta, base = now) => new Date(base + delta).toISOString().replace('.000Z', 'Z');
const fixture = (i, deadline, base = now, flags = {}) => ({
  slug: 'event-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa' + i,
  payload: JSON.stringify(
    validateEvent({
      name: '<title> Synthetic event ' + i,
      url: 'https://events.example.net/event-' + i,
      start: date(15 * day, base),
      deadline,
      format: 'online',
      category: i === 0 ? 'hackathon' : 'conference',
      registration: 'open',
      source_checked_at: date(-day, base),
      organizer: '<img src=x> Example organizer',
    }),
  ),
  ...flags,
});
const env = (rows) => ({
  EVENTS_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) },
  CATALOG_ENABLED: 'true',
  NATURAL_SEARCH_ENABLED: 'true',
  PUBLIC_SITE_URL: 'https://community.example.net/',
});

test('deadline urgency uses verified, future general deadlines, not registration guarantees', () => {
  const e = publicEvent(fixture(0, date(7 * day)), now);
  assert.equal(approachingDeadline(e, now), 7);
  assert.equal(approachingDeadline({ ...e, deadline_at: date(7 * day + 1000) }, now), null);
  assert.equal(approachingDeadline({ ...e, deadline_at: date(1) }, now), 1);
  assert.equal(approachingDeadline({ ...e, deadline_at: date(0) }, now), null);
  for (const flags of [
    { deadline_at: null },
    { event_recheck_required: true },
    { stale: true },
    { registration_state: 'closed' },
    { event_phase: 'cancelled' },
    { event_phase: 'completed' },
  ]) {
    assert.equal(approachingDeadline({ ...e, ...flags }, now), null);
  }
  const html = card(e, now);
  assert.match(html, /一般募集期限まで7日以内/);
  assert.match(html, /data-category="hackathon"/);
  assert.match(html, /class="event-art" aria-hidden="true"/);
  assert.match(html, /&lt;title&gt; Synthetic event 0/);
  assert.match(html, /&lt;img src=x&gt; Example organizer/);
  assert.doesNotMatch(html, /<img |<script/);
});

test('sort and deadline navigation preserves all filters while resetting pagination', () => {
  const params = new URLSearchParams('category=meetup&region=kansai&sort=new&page=4');
  const html = listOrder({ deadline: null, sort: 'new' }, params);
  assert.match(
    html,
    /aria-current="true" href="\/events\/\?category=meetup&amp;region=kansai&amp;sort=new">新着順/,
  );
  assert.match(html, /category=meetup&amp;region=kansai&amp;sort=deadline">募集期限順/);
  assert.match(html, /category=meetup&amp;region=kansai&amp;sort=new&amp;deadline=future">期限前/);
  assert.doesNotMatch(html, /page=/);
});

test('list summary is page scoped and natural presets remain POST with no AI consent', async () => {
  // The persisted facts have second precision; normalize the dynamic reference accordingly.
  const at = Math.floor(Date.now() / 1000) * 1000;
  const rows = [
    fixture(0, date(day, at), at),
    fixture(1, date(10 * day, at), at),
    fixture(2, null, at),
    fixture(3, date(day, at), at, { event_recheck_required: true }),
  ];
  const response = await listPage(new Request('https://community.example.net/events/'), env(rows));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /このページに4件/);
  assert.match(html, /うち一般募集期限が7日以内：1件/);
  assert.match(html, /class="event-list"/);
  assert.match(html, /学生支援/);
  assert.match(html, /<form class="natural-presets" method="post" action="\/events\/ai\/"/);
  const presets = html.match(/<form class="natural-presets"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? '';
  assert.doesNotMatch(presets, /aiCompletion/);
  assert.match(presets, /name="query" value="関西でインフラの勉強会"/);
  const result = await naturalSearchPage(
    new Request('https://community.example.net/events/ai/', {
      method: 'POST',
      headers: {
        Origin: 'https://community.example.net',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ query: '関西でインフラの勉強会' }),
    }),
    env(rows),
  );
  assert.equal(result.status, 200);
  assert.match(await result.text(), /この条件で検索する/);
  const empty = await listPage(new Request('https://community.example.net/events/'), env([]));
  assert.match(await empty.text(), /このページに0件/);
});
