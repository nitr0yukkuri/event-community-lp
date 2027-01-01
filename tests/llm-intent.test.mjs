import test from 'node:test';
import assert from 'node:assert/strict';
import { interpret } from '../shared/search/intent.mjs';
import {
  interpretWithLlm,
  leftover,
  schema,
  prompt,
  blocksFragment,
  judgeFragment,
} from '../shared/search/llm-intent.mjs';

const now = Date.parse('2026-12-14T00:00:00Z');
const limiter = (success = true) => ({ limit: async () => ({ success }) });
const make = (reply, extra = {}) => {
  const calls = [];
  const env = {
    LLM_INTENT_ENABLED: 'true',
    LLM_RATE_LIMIT: limiter(),
    AI: {
      run: async (model, input) => {
        calls.push({ model, input });
        if (reply instanceof Error) throw reply;
        return typeof reply === 'function' ? reply() : { response: reply };
      },
    },
    ...extra,
  };
  return { env, calls };
};
const filler = '広島あたりでRustの勉強会ってある？'; // rules hold every condition; only "あたりって" remains
const ruleArgs = interpret(filler, now).args;

test('the fixture really is rules-complete except for a short leftover', () => {
  assert.equal(interpret(filler, now).status, 'clarify');
  assert.deepEqual(ruleArgs, { prefecture: '広島県', tag: 'rust', category: 'meetup' });
  assert.equal(leftover(interpret(filler, now)), 'あたりって');
});

test('rules decide first; the model is not called when they succeed', async () => {
  const { env, calls } = make({ verdict: 'filler' });
  const r = await interpretWithLlm('大阪でGoの勉強会', env, now);
  assert.equal(r.status, 'ready');
  assert.equal(r.source, 'rules');
  assert.equal(calls.length, 0);
});

test('model is used only when enabled, bound and rate limited', async () => {
  for (const patch of [
    { LLM_INTENT_ENABLED: 'false' },
    { AI: undefined },
    { LLM_RATE_LIMIT: undefined },
  ]) {
    const { env, calls } = make({ verdict: 'filler' }, patch);
    const r = await interpretWithLlm(filler, env, now);
    assert.equal(r.status, 'clarify');
    assert.equal(r.source, 'rules');
    assert.equal(calls.length, 0);
  }
});

test('a filler verdict releases exactly the rule-extracted conditions and sends only the fragment', async () => {
  const { env, calls } = make({ verdict: 'filler' });
  const r = await interpretWithLlm(filler, env, now);
  assert.equal(r.status, 'ready');
  assert.equal(r.source, 'llm');
  assert.equal(r.judged, 'あたりって');
  assert.deepEqual(r.args, ruleArgs);
  assert.equal(calls.length, 1);
  const sent = JSON.stringify(calls[0].input);
  assert.equal(calls[0].input.messages.at(-1).content, 'あたりって');
  assert.ok(!sent.includes('広島') && !sent.includes('Rust') && !sent.includes('勉強会'));
  assert.equal(calls[0].input.temperature, 0);
  assert.deepEqual(schema.properties.verdict.enum, ['filler', 'condition']);
  assert.ok(prompt.includes('迷ったら condition'));
});

test('a condition verdict, or any unusable answer, keeps the rule result', async () => {
  const base = interpret(filler, now);
  const replies = [
    { verdict: 'condition' },
    { verdict: 'maybe' },
    { verdict: 'filler', region: 'kansai' },
    { verdict: 'filler', args: { tag: 'go' } },
    {},
    'not json',
    { response: 'x'.repeat(5000) },
    new Error('boom'),
  ];
  for (const reply of replies) {
    const { env } = make(
      reply instanceof Error || typeof reply === 'string'
        ? () => {
            if (reply instanceof Error) throw reply;
            return reply;
          }
        : reply,
    );
    const r = await interpretWithLlm(filler, env, now);
    assert.equal(r.status, 'clarify', JSON.stringify(reply));
    assert.equal(r.source, 'rules');
    assert.deepEqual(r.args, base.args);
    assert.deepEqual(r.reasons, base.reasons);
  }
});

test('chat-completion output and string JSON are understood', async () => {
  const { env } = make(null);
  env.AI.run = async () => ({
    choices: [{ message: { role: 'assistant', content: '{\n  "verdict": "filler"\n}' } }],
  });
  assert.equal((await interpretWithLlm(filler, env, now)).source, 'llm');
  env.AI.run = async () => ({ response: '答え: {"verdict":"filler"} 以上' });
  assert.equal((await interpretWithLlm(filler, env, now)).source, 'llm');
  env.AI.run = async () => ({ choices: [{ message: { content: null } }] });
  assert.equal((await interpretWithLlm(filler, env, now)).source, 'rules');
});

test('only a short, non-Latin leftover after real rule conditions is ever sent', async () => {
  const cases = [
    'あたりって', // no condition at all
    '大阪でElixirのもくもく会', // Latin letters: probably a technology name
    '大阪でRustの勉強会、できれば駅から近くて静かな会場で開催していて子供も連れて行ける所', // too long
    'Rustの勉強会あたり2000番', // digits
  ];
  for (const q of cases) {
    const { env, calls } = make({ verdict: 'filler' });
    const r = await interpretWithLlm(q, env, now);
    assert.notEqual(r.source, 'llm', q);
    assert.equal(calls.length, 0, q);
  }
});

test('avoidance and negation wording is never judged by the model', async () => {
  for (const q of [
    '東京は避けたい、PHPの勉強会',
    '大阪は嫌なPHPの勉強会',
    'Rustの勉強会、東京以外あたり',
    '東京を外したPHPの勉強会',
    'PHPの勉強会で東京はいらない',
    '東京は行きたくないPHPの勉強会',
  ]) {
    const { env, calls } = make({ verdict: 'filler' });
    const r = await interpretWithLlm(q, env, now);
    assert.notEqual(r.source, 'llm', q);
    assert.equal(calls.length, 0, q);
    assert.equal(r.status, 'clarify', q);
  }
});

test('rule safety guards and sensitive texts never reach the model', async () => {
  for (const q of [
    '大阪でRust以外の勉強会あたり',
    '大阪でGoまたはRustの勉強会あたり',
    '学生限定のRust勉強会あたり',
    '大阪で交通費支援ありのRust勉強会あたり',
    '専門学生のRust勉強会あたり',
    'Rustの勉強会 登壇あたり',
    '来月か再来週のRust勉強会あたり',
  ]) {
    const { env, calls } = make({ verdict: 'filler' });
    const r = await interpretWithLlm(q, env, now);
    assert.notEqual(r.source, 'llm', q);
    assert.equal(calls.length, 0, q);
  }
});

test('rate limiting, limiter failure and slow models fall back to rules', async () => {
  const limited = make({ verdict: 'filler' }, { LLM_RATE_LIMIT: limiter(false) });
  const a = await interpretWithLlm(filler, limited.env, now);
  assert.equal(a.source, 'rules');
  assert.equal(a.llm, 'rate_limited');
  assert.equal(limited.calls.length, 0);
  const broken = make(
    { verdict: 'filler' },
    {
      LLM_RATE_LIMIT: {
        limit: async () => {
          throw Error('down');
        },
      },
    },
  );
  assert.equal((await interpretWithLlm(filler, broken.env, now)).source, 'rules');
  assert.equal(broken.calls.length, 0);
  const slow = make(null);
  slow.env.AI.run = () => new Promise(() => {});
  const started = Date.now();
  const b = await interpretWithLlm(filler, slow.env, now);
  assert.equal(b.source, 'rules');
  assert.ok(Date.now() - started < 6000);
});

test('fresh avoidance wordings never reach the model, and real fillers still can', async () => {
  const wordings = [
    'は遠慮したい',
    'は勘弁',
    'は無理',
    'はパス',
    'じゃなくて',
    'ではなく',
    'は対象外',
    'はちょっと',
    'は困る',
    'はお断り',
    'は控えたい',
    'は無し',
    'はやめて',
    'の外で',
    'は勘弁して',
    'はノーサンキュー',
    'は含まずに',
    'は不可',
    'は不便',
  ];
  for (const city of ['東京', '大阪'])
    for (const w of wordings) {
      const q = `${city}${w}、PHPの勉強会`;
      const { env, calls } = make({ verdict: 'filler' });
      const r = await interpretWithLlm(q, env, now);
      assert.notEqual(r.source, 'llm', q);
      assert.equal(calls.length, 0, q);
      assert.equal(r.status, 'clarify', q);
    }
  const probe = JSON.parse(
    (await import('node:fs')).readFileSync(
      new URL('../ml/datasets/leftover-probe-v0.1.json', import.meta.url),
      'utf8',
    ),
  );
  for (const item of probe.items.filter((i) => i.expected === 'filler'))
    assert.equal(blocksFragment(item.text), false, item.text);
});

test('legacy filler judgment never drops non-equivalent geographic scopes', async () => {
  let rateCalls = 0;
  const { env, calls } = make(
    { verdict: 'filler' },
    {
      LLM_RATE_LIMIT: {
        limit: async () => {
          rateCalls++;
          return { success: true };
        },
      },
    },
  );
  for (const area of ['京阪神', '中京', '首都圏']) {
    const query = area + 'の勉強会';
    const base = interpret(query, now);
    assert.equal(base.status, 'clarify', query);
    assert.deepEqual(base.args, { category: 'meetup' }, query);
    assert.equal(leftover(base), null, query);
    assert.equal(blocksFragment(area), true, query);
    assert.equal(await judgeFragment(area, env), 'condition', query);
    const r = await interpretWithLlm(query, env, now);
    assert.equal(r.status, 'clarify', query);
    assert.deepEqual(r.args, base.args, query);
    assert.deepEqual(r.reasons, base.reasons, query);
  }
  assert.equal(calls.length, 0);
  assert.equal(rateCalls, 0);
  const exact = await interpretWithLlm('関西の勉強会', env, now);
  assert.equal(exact.status, 'ready');
  assert.deepEqual(exact.args, { region: 'kansai', category: 'meetup' });
  assert.equal(calls.length, 0);
  const genuineFiller = await interpretWithLlm(filler, env, now);
  assert.equal(genuineFiller.source, 'llm');
  assert.deepEqual(genuineFiller.args, ruleArgs);
  assert.equal(calls.length, 1);
  assert.equal(rateCalls, 1);
});
