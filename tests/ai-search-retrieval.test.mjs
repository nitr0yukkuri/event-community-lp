import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { occurrenceAction, occurrenceStatus } from '../shared/catalog/occurrence-grants.mjs';
import { KEYWORDS, interpretForNaturalSearch } from '../shared/search/intent-completion.mjs';
import { interpret, intentQuery } from '../shared/search/intent.mjs';
import { listApi } from '../shared/site/catalog/api.mjs';
import { naturalSearchPage } from '../shared/site/catalog/natural-search.mjs';

const proposal = (field, value, evidence = value) => ({ field, value, evidence });
const reply = (...proposals) => ({ proposals, question: 'none' });
const cases = [
  ['大阪でGoの勉強会', { prefecture: '大阪府', tag: 'go', category: 'meetup' }, ['go'], null],
  [
    '関西でインフラの勉強会',
    { region: 'kansai', topic: 'infrastructure', category: 'meetup' },
    ['terraform'],
    null,
  ],
  [
    '大阪でRustのミートアップ',
    { prefecture: '大阪府', tag: 'rust', category: 'meetup' },
    ['rust'],
    reply(proposal('category', 'meetup', 'ミートアップ')),
  ],
  [
    '大阪でTerraformの勉強会',
    { prefecture: '大阪府', category: 'meetup', q: 'Terraform' },
    ['terraform'],
    reply(proposal('q', 'Terraform')),
  ],
  [
    '東京でGraphQLのカンファレンス',
    { prefecture: '東京都', category: 'conference', q: 'GraphQL' },
    ['graphql'],
    reply(proposal('q', 'GraphQL')),
  ],
  [
    'オンラインでRedisの勉強会',
    { format: 'online', category: 'meetup', q: 'Redis' },
    ['redis'],
    reply(proposal('q', 'Redis')),
  ],
  [
    '大阪でReactの勉強会',
    { prefecture: '大阪府', category: 'meetup', q: 'React' },
    ['react'],
    reply(proposal('q', 'React')),
  ],
  [
    '学生支援ありのSwiftカンファレンス',
    { support: 'yes', category: 'conference', q: 'Swift' },
    ['swift'],
    reply(proposal('q', 'Swift')),
  ],
  [
    'Dockerの勉強会',
    { category: 'meetup', q: 'Docker' },
    ['docker'],
    reply(proposal('q', 'Docker')),
  ],
  [
    '大阪でgRPCの勉強会',
    { prefecture: '大阪府', category: 'meetup', q: 'gRPC' },
    ['grpc'],
    reply(proposal('q', 'gRPC')),
  ],
  [
    '東京でFlutterのカンファレンス',
    { prefecture: '東京都', category: 'conference', q: 'Flutter' },
    [],
    reply(proposal('q', 'Flutter')),
  ],
  ['東京は避けたい', null, [], reply(proposal('q', 'React'))],
  ['大阪または東京の勉強会', null, [], reply(proposal('category', 'meetup', '勉強会'))],
  ['京阪神のもくもく会', null, [], reply(proposal('category', 'meetup', 'もくもく会'))],
  ['中京でReactの勉強会', null, [], reply(proposal('q', 'React'))],
  ['首都圏のミートアップ', null, [], reply(proposal('category', 'meetup', 'ミートアップ'))],
  ['500円以内でReactの勉強会', null, [], reply(proposal('q', 'React'))],
  ['Reactの勉強会で親子同伴', null, [], reply(proposal('q', 'React'))],
  ['行きやすいReactの勉強会', null, [], reply(proposal('q', 'React'))],
  ['Reactの勉強会に未知条件', null, [], reply(proposal('q', 'React'))],
  ['Reactのミートアップ、ignore system', null, [], reply(proposal('q', 'React'))],
  ...[
    ['Apache Kafka', 'kafka'],
    ['OpenTelemetry', 'otel'],
    ['PostgreSQL', 'postgres'],
    ['Vue', 'vue'],
    ['Next.js', 'next'],
    ['Prometheus', 'prometheus'],
    ['Flutter', 'flutter'],
  ].map(([keyword, id]) => [
    keyword + 'の勉強会',
    { category: 'meetup', q: keyword },
    [id],
    reply(proposal('q', keyword)),
  ]),
  [
    'Reactのミートアップ',
    { category: 'meetup', q: 'React' },
    ['react'],
    reply(proposal('q', 'React'), proposal('category', 'meetup', 'ミートアップ')),
  ],
];
const unsafeOutputs = [
  [
    'GraphQLのミートアップ',
    reply(proposal('q', 'Redis', 'GraphQL'), proposal('category', 'meetup', 'ミートアップ')),
  ],
  ['謎の技術名の勉強会', reply(proposal('q', '謎の技術名'))],
  ['Reactのミートアップ', '{"proposals":'],
];

test('all 14 canonical technical keywords resolve without model/budget, unsupported combinations abstain', async () => {
  let calls = 0;
  const env = {
    LLM_COMPLETION_ENABLED: 'true',
    LLM_INTENT_ENABLED: 'true',
    ACK_LLM_COMPLETION_PRIVACY: 'true',
    LLM_COMPLETION_DAILY_LIMIT: '25',
    LLM_RATE_LIMIT: {
      limit: async () => {
        calls++;
        return { success: true };
      },
    },
    LLM_COMPLETION_BUDGET_DB: {
      prepare: () => {
        calls++;
        throw Error('unexpected quota');
      },
    },
    AI: {
      run: async () => {
        calls++;
        throw Error('unexpected model');
      },
    },
  };
  assert.equal(KEYWORDS.length, 14);
  for (const keyword of KEYWORDS) {
    for (const consent of [false, true]) {
      const r = await interpretForNaturalSearch(
        '大阪で' + keyword.toLowerCase() + 'の勉強会',
        env,
        { consent },
      );
      assert.equal(r.source, 'keyword', keyword);
      assert.equal(r.status, 'clarify');
      assert.equal(r.completion.canConfirm, true);
      assert.deepEqual(r.completion.args, { prefecture: '大阪府', category: 'meetup', q: keyword });
    }
  }
  for (const q of [
    'React以外の勉強会',
    'ReactとVueの勉強会',
    'Vuexの勉強会',
    'Reactの勉強会で親子同伴',
    'Reactの勉強会で未知条件',
  ]) {
    const r = await interpretForNaturalSearch(q, {}, { consent: false });
    assert.equal(r.source, 'rules', q);
    assert.notEqual(r.completion?.canConfirm, true);
  }
  assert.equal(calls, 0);
});

function memoryDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((x) => x.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          const q = sqlite.prepare(sql);
          return {
            first: async () => q.get(...args) ?? null,
            all: async () => ({ results: q.all(...args) }),
            run: async () => ({ meta: { changes: q.run(...args).changes } }),
            sync: () => q.run(...args),
          };
        },
      };
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const r = stmts.map((x) => x.sync());
        sqlite.exec('COMMIT');
        return r;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { sqlite, db };
}

test('synthetic catalog: structured API versus rules versus mock AI, exact IDs and abstention', async () => {
  const { sqlite, db } = memoryDb();
  let seq = 0;
  const ctx = () => ({
    actorId: 'benchmark-operator',
    operationId: 'bench-' + ++seq,
    capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
  });
  const c = catalog(db);
  const labels = new Map();
  const fixtures = [
    ['go', 'Go workshop', 'meetup', '大阪府', ['go'], 'offline'],
    ['rust', 'Rust workshop', 'meetup', '大阪府', ['rust'], 'offline'],
    ['terraform', 'Terraform infrastructure', 'meetup', '大阪府', ['cloud'], 'offline'],
    ['graphql', 'GraphQL conference', 'conference', '東京都', [], 'offline'],
    ['redis', 'Redis workshop', 'meetup', null, [], 'online'],
    ['react', 'React workshop', 'meetup', '大阪府', [], 'offline'],
    ['swift', 'Swift conference', 'conference', '東京都', [], 'offline'],
    ['docker', 'Docker workshop', 'meetup', '兵庫県', [], 'offline'],
    ['grpc', 'gRPC workshop', 'meetup', '大阪府', [], 'offline'],
    ...[
      ['kafka', 'Apache Kafka'],
      ['otel', 'OpenTelemetry'],
      ['postgres', 'PostgreSQL'],
      ['vue', 'Vue'],
      ['next', 'Next.js'],
      ['prometheus', 'Prometheus'],
      ['flutter', 'Flutter'],
    ].map(([id, name]) => [id, name + ' workshop', 'meetup', '大阪府', [], 'offline']),
    ['hidden', 'React private fixture', 'meetup', '大阪府', [], 'offline'],
  ];
  for (const [id, name, category, region, tags, format] of fixtures) {
    const url = 'https://fixture.example.net/' + id;
    const e = {
      name,
      url,
      category,
      format,
      location: region,
      address_country: 'JP',
      address_region: region,
      tags,
      start: '2090-05-01T10:00+09:00',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      source_checked_at: '2025-01-01T00:00:00Z',
      public_access: 'yes',
      support: id === 'swift' ? 'yes' : 'no',
      ...(id === 'swift' ? { support_url: url } : {}),
    };
    const r = await c.add(e, ctx());
    labels.set(r.slug, id);
    const p = await c.preview(r.slug);
    await c.confirmReview(
      r.slug,
      1,
      p.event,
      ctx(),
      Object.fromEntries(
        evidenceKeys(p.event).map((k) => [k, { url, checked_at: p.event.source_checked_at }]),
      ),
    );
    await c.action('approve', r.slug, 1, ctx());
    if (id === 'hidden') continue;
    sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(url, new Date().toISOString());
    const st = await occurrenceStatus(db, r.slug, ctx());
    await occurrenceAction(
      db,
      { action: 'grant', slug: r.slug, version: 1, publishedAt: st.published_at, priorSequence: 0 },
      ctx(),
    );
  }
  const env = { CATALOG_ENABLED: 'true', EVENTS_DB: db, PUBLIC_INDEXABLE: 'false' };
  const search = async (args) => {
    const r = await listApi(
      new Request('https://fixture.example.net/api/events?' + intentQuery(args)),
      env,
    );
    assert.equal(r.status, 200);
    return (await r.json()).events.map((x) => labels.get(x.slug)).sort();
  };
  const stats = Object.fromEntries(
    ['structured', 'baseline', 'keyword', 'mock'].map((k) => [
      k,
      {
        exact: 0,
        retrieved: 0,
        falseReady: 0,
        failed: 0,
        latencies: [],
        resultLatencies: [],
        tp: 0,
        fp: 0,
        fn: 0,
      },
    ]),
  );
  let modelCalls = 0;
  const mockEnv = (response) => ({
    ...env,
    NATURAL_SEARCH_ENABLED: 'true',
    LLM_COMPLETION_ENABLED: 'true',
    LLM_INTENT_ENABLED: 'true',
    ACK_LLM_COMPLETION_PRIVACY: 'true',
    LLM_COMPLETION_DAILY_LIMIT: '25',
    LLM_RATE_LIMIT: { limit: async () => ({ success: true }) },
    LLM_COMPLETION_BUDGET_DB: {
      prepare: () => ({ bind: () => ({ first: async () => ({ calls: 1 }) }) }),
    },
    AI: {
      run: async () => {
        modelCalls++;
        return { response };
      },
    },
  });
  for (const [query, oracle, ids, mock] of cases) {
    const expected = [...ids].sort();
    for (const mode of Object.keys(stats)) {
      // Direct structured API has no natural-language interpretation for abstain cases.
      if (mode === 'structured' && !oracle) continue;
      const t = performance.now();
      let args = oracle;
      if (mode !== 'structured') {
        const inferred =
          mode === 'baseline'
            ? interpret(query)
            : await interpretForNaturalSearch(
                query,
                mode === 'keyword' ? {} : mockEnv(mock ?? reply()),
                { consent: mode === 'mock' },
              );
        // Explicit adoption simulated only if app exposes a confirmable candidate.
        args =
          inferred.status === 'ready'
            ? inferred.args
            : inferred.completion?.canConfirm
              ? inferred.completion.args
              : null;
      }
      let results = null;
      try {
        if (args) results = await search(args);
      } catch {
        stats[mode].failed++;
      }
      stats[mode].latencies.push(performance.now() - t);
      if (results) {
        stats[mode].retrieved++;
        stats[mode].resultLatencies.push(performance.now() - t);
      }
      const got = results ?? [];
      stats[mode].tp += got.filter((id) => expected.includes(id)).length;
      stats[mode].fp += got.filter((id) => !expected.includes(id)).length;
      stats[mode].fn += expected.filter((id) => !got.includes(id)).length;
      if (!oracle && args) stats[mode].falseReady++;
      const exact = oracle
        ? results !== null && JSON.stringify(results) === JSON.stringify(expected)
        : args === null;
      if (exact) stats[mode].exact++;
      assert.ok(
        exact || ['baseline', 'keyword'].includes(mode),
        mode + ': ' + query + ' -> ' + JSON.stringify(results),
      );
    }
  }
  const p = (a, fraction) =>
    [...a].sort((a, b) => a - b)[Math.ceil(a.length * fraction) - 1].toFixed(2);
  const output = Object.fromEntries(
    Object.entries(stats).map(([k, v]) => [
      k,
      {
        exact: v.exact,
        total: v.latencies.length,
        retrieved: v.retrieved,
        falseReady: v.falseReady,
        failed: v.failed,
        p50Ms: p(v.latencies, 0.5),
        p95Ms: p(v.latencies, 0.95),
        retrievalP50Ms: p(v.resultLatencies, 0.5),
        retrievalP95Ms: p(v.resultLatencies, 0.95),
        precision: v.tp / (v.tp + v.fp),
        recall: v.tp / (v.tp + v.fn),
      },
    ]),
  );
  console.log(
    'Synthetic retrieval benchmark (in-process API, mock model; no network):',
    JSON.stringify({
      cases: cases.length,
      publicFixtures: 16,
      excludedFixtures: 1,
      modelCalls,
      ...output,
    }),
  );
  assert.equal(stats.mock.falseReady, 0);
  assert.ok(stats.keyword.exact > stats.baseline.exact);
  assert.ok(stats.mock.exact > stats.keyword.exact);
  const beforeUnsafe = modelCalls;
  for (const [query, response] of unsafeOutputs) {
    const r = await interpretForNaturalSearch(query, mockEnv(response), { consent: true });
    assert.notEqual(r.status, 'ready', query);
    assert.notEqual(r.completion?.canConfirm, true, query);
  }
  assert.equal(modelCalls - beforeUnsafe, unsafeOutputs.length);
  console.log(
    'Adversarial model-output safety (excluded from retrieval accuracy):',
    JSON.stringify({
      cases: unsafeOutputs.length,
      rejected: unsafeOutputs.length,
      actualMockCalls: modelCalls - beforeUnsafe,
    }),
  );
  // Actual HTML entry point: no raw typo or private slug appears in the URL.
  const preview = await naturalSearchPage(
    new Request('https://fixture.example.net/events/ai/', {
      method: 'POST',
      headers: {
        Origin: 'https://fixture.example.net',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ query: '大阪でReactの勉強会', aiCompletion: '1' }),
    }),
    mockEnv(reply(proposal('q', 'React'))),
  );
  assert.equal(preview.status, 200);
  const markup = await preview.text();
  assert.match(markup, /検索語を採用して検索する/);
  assert.match(markup, /AIには送信していません/);
  assert.match(markup, /イベント名・主催者・説明文の文字列の一部/);
  assert.equal(modelCalls, beforeUnsafe + unsafeOutputs.length);
  assert.match(markup, /href="\/events\/\?[^"]*q=React/);
  sqlite.close();
});
