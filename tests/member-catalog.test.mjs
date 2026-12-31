import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogAction, SIZE } from '../workers/publisher/member-catalog.mjs';
import { PAGE_SIZE } from '../shared/site/catalog/constants.mjs';
import { commands } from '../workers/publisher/commands.mjs';
const env = { PUBLIC_SITE_URL: 'https://community.example.net/' };
const role = '623456789012345678';
const slash = (options = []) => ({
  type: 2,
  member: { roles: [role] },
  data: { name: 'events', type: 1, options },
});
const click = (c, v) => ({
  type: 3,
  member: { roles: [role] },
  data: { component_type: c.type, custom_id: c.custom_id, ...(v ? { values: [v] } : {}) },
});
const e = (n) => ({
  slug: 'event-aaaaaaaa-aaaa-aaaa-aaaa-' + String(n).padStart(12, '0'),
  name: 'Event ' + n,
  category: 'meetup',
  support: 'unknown',
  start_at: '2089-12-31T23:00:00Z',
});
const all = (m) => m.components.flatMap((r) => r.components);
const button = (m, label) => {
  const b = all(m).find((c) => c.label === label);
  assert.ok(b, label);
  return b;
};
function list(events) {
  return async (url) => {
    const p = new URL(url).searchParams,
      page = Number(p.get('page') || 1);
    const rows = events.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    return Response.json({ events: rows, page, hasNext: events.length > page * PAGE_SIZE });
  };
}
test('browse every row exactly once across Site pages, in both directions', async () => {
  assert.equal(PAGE_SIZE % SIZE, 0);
  const events = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => e(i + 1)),
    seen = [];
  let interaction = slash(),
    last;
  for (let n = 1; n <= Math.ceil(events.length / SIZE); n++) {
    const out = await catalogAction(interaction, env)(list(events));
    assert.equal(button(out, '前へ').disabled, n === 1);
    assert.equal(button(out, '次へ').disabled, n === Math.ceil(events.length / SIZE));
    const ids = all(out).flatMap((c) => (c.custom_id ? [c.custom_id] : []));
    assert.ok(ids.every((v) => v.length <= 100));
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(out.embeds[0].fields.length <= SIZE);
    seen.push(...out.embeds[0].fields.map((f) => f.value.match(/\[Event (\d+)\]/)[1]));
    assert.match(out.embeds[0].fields[0].name, /2090\/01\/01/);
    interaction = click(button(out, '次へ'));
    last = out;
  }
  assert.deepEqual(
    seen,
    events.map((_, i) => String(i + 1)),
  );
  const prev = await catalogAction(click(button(last, '前へ')), env)(list(events));
  assert.equal(prev.embeds[0].fields.length, SIZE);
  assert.equal(new URL(button(last, 'Webで一覧を見る').url).searchParams.get('page'), '2');
});
test('category, support and period vary independently; role filters are optional explicit presets', async () => {
  const reader = {
    ...env,
    MEMBER_CATALOG_ROLE_FILTERS: JSON.stringify({
      [role]: 'region:kansai',
      '723456789012345678': 'tag:go',
    }),
  };
  const show = (i, config = reader) => catalogAction(i, config)(list([]));
  let m = await show(slash());
  assert.equal(button(m, '次へ').disabled, true);
  assert.match(m.embeds[0].description, /該当するイベントはありません/);
  const choices = all(m).find((c) => c.placeholder?.includes('ロール'));
  assert.deepEqual(choices.options, [{ label: '関西', value: 'region:kansai' }]);
  m = await show(click(choices, 'region:kansai'));
  m = await show(
    click(
      all(m).find((c) => c.placeholder === 'カテゴリを選ぶ'),
      'conference',
    ),
  );
  m = await show(click(button(m, '学生支援あり')));
  m = await show(
    click(
      all(m).find((c) => c.placeholder === '開催期間を選択'),
      'all',
    ),
  );
  m = await show(
    click(
      all(m).find((c) => c.placeholder === '一般募集期限を選択'),
      'passed',
    ),
  );
  m = await show(click(button(m, '支援期限前')));
  assert.equal(
    new URL(button(m, 'Webで一覧を見る').url).searchParams.get('support'),
    'deadline_future',
  );
  m = await show(click(button(m, '支援期限経過')));
  let p = new URL(button(m, 'Webで一覧を見る').url).searchParams;
  for (const [k, v] of Object.entries({
    when: 'all',
    category: 'conference',
    region: 'kansai',
    support: 'deadline_passed',
    deadline: 'passed',
  }))
    assert.equal(p.get(k), v);
  m = await show(click(button(m, '絞り込みリセット')));
  p = new URL(button(m, 'Webで一覧を見る').url).searchParams;
  assert.deepEqual([...p], [['when', 'upcoming']]);
  for (const raw of [
    undefined,
    'invalid',
    '{}',
    JSON.stringify({ [role]: 'category:scholarship' }),
    JSON.stringify({ [role]: 'tag:unknown' }),
  ]) {
    m = await show(slash(), { ...env, MEMBER_CATALOG_ROLE_FILTERS: raw });
    assert.ok(!all(m).some((c) => c.placeholder?.includes('ロール')));
  }
  assert.throws(() => catalogAction(click(choices, 'tag:go'), reader));
  assert.throws(() => catalogAction(slash([{ name: 'tag', type: 3, value: 'invented' }]), reader));
});
test('member command schema is distinct; errors and event titles cannot spill raw API data', async () => {
  const c = commands.find((c) => c.name === 'events');
  assert.deepEqual(
    c.options.map((o) => o.name),
    ['category', 'support', 'when', 'deadline'],
  );
  assert.deepEqual(
    c.options[0].choices.map((v) => v.value),
    ['conference', 'hackathon', 'meetup', 'other'],
  );
  const run = catalogAction(
    slash([
      { type: 3, name: 'category', value: 'other' },
      { type: 5, name: 'support', value: true },
    ]),
    env,
  );
  for (const upstream of [
    async () => new Response('internal detail', { status: 429 }),
    async () => {
      throw Error('internal detail');
    },
    async () => Response.json({ events: [], page: 5, hasNext: false }),
  ]) {
    const result = await run(upstream);
    assert.match(result.content, /時間をおいて/);
    assert.doesNotMatch(JSON.stringify(result), /internal detail/);
    assert.deepEqual(result.embeds, []);
    assert.equal(button(result, 'Webで一覧を見る').style, 5);
  }
  const m = await run(list([{ ...e(1), name: '@everyone [test](bad)\n*' }]));
  assert.match(m.embeds[0].fields[0].value, /@\u200beveryone/);
  assert.doesNotMatch(m.embeds[0].fields[0].value.split('\n')[0], /\[test\]\(bad\)|\n/);
  assert.equal(new URL(button(m, 'Webで一覧を見る').url).searchParams.get('support'), 'yes');
  const missing = await catalogAction(slash(), {})(() => assert.fail('must not fetch'));
  assert.deepEqual(missing.components, []);
});
