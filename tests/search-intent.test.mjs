import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { interpret, intentQuery } from '../shared/search/intent.mjs';
import { FACET_LABELS, ROLE_HINTS } from '../shared/catalog/facets.mjs';
const cases = JSON.parse(
  readFileSync(new URL('./fixtures/search-intent.json', import.meta.url), 'utf8'),
);
test('synthetic Japanese intent regression and abstention cases', () => {
  for (const [q, status, args] of cases) {
    const v = interpret(q, Date.parse('2026-12-10T03:00:00Z'));
    assert.equal(v.status, status, q);
    if (args) assert.deepEqual(v.args, args, q);
    if (v.status === 'ready') assert.ok(intentQuery(v.args).startsWith('country=JP'));
  }
});
test('JST date boundary and unsupported explicit requirements', () => {
  assert.deepEqual(interpret('明日の勉強会', Date.parse('2026-12-31T15:01:00Z')).args, {
    category: 'meetup',
    startDate: '2027-01-02',
    endDate: '2027-01-03',
  });
  assert.equal(interpret('懇親会なしの勉強会').status, 'clarify');
});

test('general attendance eligibility is not confused with scholarship eligibility', () =>
  assert.equal(interpret('専門学生でも応募できるハッカソン').status, 'clarify'));

test('exact technologies and incompatible geography', () => {
  assert.equal(interpret('Kubernetesの勉強会').args.tag, 'kubernetes');
  assert.equal(interpret('Javaの勉強会').args.tag, 'java');
  assert.equal(interpret('オンラインの大阪の勉強会').status, 'clarify');
  assert.equal(interpret('オンラインの関西勉強会').status, 'clarify');
});

test('specific technology queries never broaden to parent tags', () => {
  for (const [q, t] of [
    ['WebGPU', 'webgpu'],
    ['WebGL', 'webgl'],
    ['Three.js', 'threejs'],
    ['生成AI', 'generative_ai'],
    ['機械学習', 'machine_learning'],
    ['LLM', 'llm'],
    ['AWS', 'aws'],
    ['Azure', 'azure'],
  ]) {
    const x = interpret(q + 'の勉強会');
    assert.equal(x.status, 'ready', q);
    assert.equal(x.args.tag, t, q);
  }
  assert.equal(interpret('Rustyの勉強会').status, 'clarify');
});

test('relative event periods use JST calendar boundaries and never treat deadlines as dates', () => {
  const fri = Date.parse('2026-12-11T15:30:00Z'); // Saturday 00:30 JST
  for (const [q, start, end] of [
    ['今週末の勉強会', '2026-12-12', '2026-12-14'],
    ['週末の勉強会', '2026-12-12', '2026-12-14'],
    ['来週末の勉強会', '2026-12-19', '2026-12-21'],
    ['今月の勉強会', '2026-12-01', '2027-01-01'],
    ['来月の勉強会', '2027-01-01', '2027-02-01'],
  ]) {
    const r = interpret(q, fri);
    assert.equal(r.status, 'ready', q);
    assert.equal(r.args.startDate, start, q);
    assert.equal(r.args.endDate, end, q);
    assert.ok(intentQuery(r.args).includes('startDate='));
  }
  assert.equal(interpret('来月締切のイベント', fri).status, 'clarify');
  assert.equal(interpret('来月応募できるイベント', fri).status, 'clarify');
  assert.equal(interpret('今週末と来月の勉強会', fri).status, 'clarify');
  assert.equal(interpret('再来週の勉強会', fri).status, 'clarify');
});

test('lodging support is explicit and unsupported negation remains clarification', () => {
  const r = interpret('学生支援と宿泊費支援のある勉強会');
  assert.equal(r.status, 'ready');
  assert.equal(r.args.lodgingSupport, true);
  assert.equal(r.args.category, 'meetup');
  const both = interpret('学生支援と宿泊費支援と交通費支援の勉強会');
  assert.equal(both.status, 'ready');
  assert.equal(both.args.travelSupport, true);
  assert.equal(both.args.lodgingSupport, true);
  assert.equal(interpret('宿泊費支援なしの勉強会').status, 'clarify');
  assert.equal(interpret('宿泊費支援金額が1万円の勉強会').status, 'clarify');
});

test('event fee and networking are separate; social fees stay unsupported', () => {
  for (const [q, fee] of [
    ['懇親会付きで参加費無料のGo勉強会', 'free'],
    ['懇親会ありで参加費有料のGo勉強会', 'paid'],
    ['懇親会付き、参加費無料のGo勉強会', 'free'],
  ]) {
    const r = interpret(q);
    assert.equal(r.status, 'ready', q);
    assert.deepEqual(r.args, { category: 'meetup', tag: 'go', networking: 'yes', fee }, q);
    const p = new URLSearchParams(intentQuery(r.args));
    assert.equal(p.get('networking'), 'yes');
    assert.equal(p.get('fee'), fee);
  }
  for (const q of [
    '懇親会が無料のGo勉強会',
    '懇親会の参加費無料のGo勉強会',
    '無料の懇親会付きGo勉強会',
    '懇親会付きで参加費無料、懇親会費は有料のGo勉強会',
    '懇親会付きで参加費無料、懇親会は無料のGo勉強会',
    '懇親会付きで参加費無料ではないGo勉強会',
    '懇親会付きで参加費無料、参加費有料のGo勉強会',
  ])
    assert.equal(interpret(q).status, 'clarify', q);
});

test('travel and lodging searches require an explicit student-support scope', () => {
  for (const q of [
    '交通費支援ありのカンファレンス',
    '宿泊費支援のある勉強会',
    '社会人の交通費補助付き勉強会',
  ]) {
    const r = interpret(q);
    assert.equal(r.status, 'clarify', q);
    assert.deepEqual(r.args, {}, q);
    assert.match(r.reasons.join(''), /学生向け/);
  }
  for (const [q, key] of [
    ['学生支援と交通費支援のあるカンファレンス', 'travelSupport'],
    ['スカラシップと宿泊費支援のある勉強会', 'lodgingSupport'],
  ]) {
    const r = interpret(q);
    assert.equal(r.status, 'ready', q);
    assert.equal(r.args[key], true, q);
  }
});

test('networking, event fee, and student support preserve independent safety boundaries', () => {
  const r = interpret('学生支援と交通費支援と懇親会付きで参加費無料のGo勉強会');
  assert.equal(r.status, 'ready');
  assert.deepEqual(r.args, {
    travelSupport: true,
    support: 'yes',
    category: 'meetup',
    tag: 'go',
    networking: 'yes',
    fee: 'free',
  });
  for (const q of [
    '交通費支援と懇親会付きで参加費無料のGo勉強会',
    '学生支援と交通費支援と懇親会付きで参加費無料、懇親会は無料のGo勉強会',
    '学生支援と交通費支援と懇親会付きで参加費無料ではないGo勉強会',
  ])
    assert.equal(interpret(q).status, 'clarify', q);
});

test('natural search supports confirmed region groups and infrastructure topics; overseas remains explicit-only', () => {
  const r = interpret('関西でインフラの勉強会');
  assert.equal(r.status, 'ready');
  assert.deepEqual(r.args, { category: 'meetup', region: 'kansai', topic: 'infrastructure' });
  assert.match(intentQuery(r.args), /country=JP/);
  assert.equal(interpret('関東のセキュリティ勉強会').status, 'ready');
  assert.equal(interpret('北陸・甲信越の勉強会').args.region, 'hokuriku_koshinetsu');
  assert.equal(interpret('海外のインフラ勉強会').status, 'clarify');
  assert.equal(interpret('四国のGo勉強会').status, 'clarify');
  assert.equal(interpret('関東の大阪でGo勉強会').status, 'clarify');
  assert.equal(interpret('オンラインの関西インフラ勉強会').status, 'clarify');
});

test('every formal role facet label is interpreted or explicitly unsupported', () => {
  for (const hint of ROLE_HINTS) {
    const [axis, value] = hint.split(':');
    const label = FACET_LABELS[axis][value];
    const result = interpret(label);
    if (value === 'overseas') {
      assert.equal(result.status, 'clarify', label);
      assert.match(result.reasons.join(' '), /海外/, label);
      continue;
    }
    assert.equal(result.status, 'ready', label);
    if (value === 'hokkaido') assert.equal(result.args.prefecture, '北海道');
    else if (axis === 'topic' && value !== 'infrastructure')
      assert.equal(result.args.tag, value, label);
    else assert.equal(result.args[axis], value, label);
  }
  const formal = interpret('関西でインフラ・クラウドの勉強会・LT');
  assert.equal(formal.status, 'ready');
  assert.deepEqual(formal.args, { category: 'meetup', region: 'kansai', topic: 'infrastructure' });
  assert.equal(interpret('勉強会・LT以外').status, 'clarify');
});
