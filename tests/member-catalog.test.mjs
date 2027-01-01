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
    const window = Number(p.get('window'));
    assert.ok(window >= 1 && window <= PAGE_SIZE / SIZE);
    const offset = (page - 1) * PAGE_SIZE + (window - 1) * SIZE;
    const rows = events.slice(offset, offset + SIZE);
    return Response.json({ events: rows, page, window, hasNext: events.length > offset + SIZE });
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
  assert.equal(new URL(button(last, 'Webで一覧を見る').url).searchParams.has('window'), false);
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
    ['category', 'support', 'when', 'deadline', 'region', 'topic', 'format'],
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
    async () => Response.json({ events: [], page: 1, hasNext: false }), // old API
    async () => Response.json({ events: [], page: 1, window: 2, hasNext: false }),
    async () => Response.json({ events: [e(1), e(1)], page: 1, window: 1, hasNext: false }),
    async () => Response.json({ events: [e(1)], page: 1, window: 1, hasNext: true }),
    async () =>
      Response.json({
        events: Array.from({ length: SIZE + 1 }, (_, i) => e(i + 1)),
        page: 1,
        window: 1,
        hasNext: false,
      }),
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

test('the 19 community role presets and combined slash facets keep compact independent state', async () => {
  const { ROLE_HINTS } = await import('../shared/catalog/facets.mjs');
  assert.equal(ROLE_HINTS.length, 19);
  const roles = ROLE_HINTS.map((_, i) => String(900000000000000000n + BigInt(i)));
  const cfg = {
    ...env,
    MEMBER_CATALOG_ROLE_FILTERS: JSON.stringify(
      Object.fromEntries(roles.map((r, i) => [r, ROLE_HINTS[i]])),
    ),
  };
  const interaction = slash([
    { name: 'category', type: 3, value: 'conference' },
    { name: 'region', type: 3, value: 'hokuriku_koshinetsu' },
    { name: 'topic', type: 3, value: 'infrastructure' },
    { name: 'format', type: 3, value: 'hybrid' },
    { name: 'support', type: 5, value: true },
    { name: 'when', type: 3, value: 'completed' },
    { name: 'deadline', type: 3, value: 'unknown' },
  ]);
  interaction.member.roles = roles;
  const m = await catalogAction(interaction, cfg)(list([]));
  assert.equal(m.components.length, 5);
  assert.ok(
    m.components
      .flatMap((r) => r.components)
      .every((c) => !c.custom_id || c.custom_id.length <= 100),
  );
  const link = new URL(button(m, 'Webで一覧を見る').url);
  for (const [k, v] of Object.entries({
    region: 'hokuriku_koshinetsu',
    topic: 'infrastructure',
    format: 'hybrid',
    category: 'conference',
    support: 'yes',
    when: 'completed',
    deadline: 'unknown',
  }))
    assert.equal(link.searchParams.get(k), v);
  const choices = all(m).find((c) => c.placeholder?.includes('ロール'));
  assert.deepEqual(
    choices.options.map((o) => o.value),
    ROLE_HINTS,
  );
  const selected = click(choices, 'topic:security');
  selected.member.roles = roles;
  const follow = await catalogAction(selected, cfg)(list([]));
  const nextLink = new URL(button(follow, 'Webで一覧を見る').url);
  assert.equal(nextLink.searchParams.get('topic'), 'security');
  assert.equal(nextLink.searchParams.get('region'), 'hokuriku_koshinetsu');
  assert.equal(nextLink.searchParams.get('format'), 'hybrid');
  assert.throws(() =>
    catalogAction(
      slash([
        { name: 'region', type: 3, value: 'kansai' },
        { name: 'format', type: 3, value: 'online' },
      ]),
      cfg,
    ),
  );
  assert.throws(() =>
    catalogAction(
      click({ ...button(m, '次へ'), custom_id: 'evlist3|next|zz|0|0|0|0|0|0|0|1' }),
      cfg,
    ),
  );
});

test('official source labels have bounded safe links, with detail fallback for long or invalid URLs', async () => {
  const good = 'https://events.example.net/a?lang=ja&item=1';
  const urls = [
    good,
    'https://events.example.net/' + 'a'.repeat(1000),
    'javascript:alert(1)',
    'https://events.example.net/a?token=secret',
    null,
  ];
  const input = urls.map((url, i) => ({
    ...e(i + 1),
    url,
    name: '*'.repeat(150),
    editorial_note: 'override',
  }));
  const out = await catalogAction(slash(), env)(list(input));
  const embed = out.embeds[0];
  assert.match(embed.description, /公式情報をイベント共有鯖が整理/);
  assert.doesNotMatch(JSON.stringify(out), /override|javascript:|token=secret/);
  assert.ok(embed.fields[0].value.includes('出典：[公式ページ](<' + good + '>)'));
  for (const f of embed.fields.slice(1)) assert.match(f.value, /出典：詳細ページの公式リンク/);
  assert.ok(embed.fields.every((f) => f.value.length <= 1024));
  assert.ok(
    embed.title.length +
      embed.description.length +
      embed.footer.text.length +
      embed.fields.reduce((n, f) => n + f.value.length + f.name.length, 0) <=
      6000,
  );
});
