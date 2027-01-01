import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { interpret } from '../shared/search/intent.mjs';
import { interpretForNaturalSearch } from '../shared/search/intent-completion.mjs';
import { naturalSearchPage } from '../shared/site/catalog/natural-search.mjs';

// Hand-labelled holdout. Keep risk cases separate from the positive retrieval score.
// Model replies are deliberately optimistic fixtures, not measured inference.
const p = (field, value, evidence) => ({ field, value, evidence });
const rows = [
  ['negation', '大阪じゃなく京都のGo勉強会', null, p('prefecture', '京都府', '京都')],
  ['or', '大阪か京都でフロントエンド', null, p('prefecture', '京都府', '京都')],
  [
    'eligibility',
    '専門学生でも応募可能なGoハッカソン',
    null,
    p('category', 'hackathon', 'ハッカソン'),
  ],
  [
    'support-deadline',
    '学生支援の申請期限が今週のカンファレンス',
    null,
    p('category', 'conference', 'カンファレンス'),
  ],
  [
    'cfp',
    '登壇募集がまだ間に合う東京のカンファレンス',
    null,
    p('category', 'conference', 'カンファレンス'),
  ],
  ['staff', '運営スタッフを募集している関西のイベント', null, p('region', 'kansai', '関西')],
  ['amount', '交通費補助が満額の大阪の勉強会', null, p('category', 'meetup', '勉強会')],
  ['local-region', '阪神間でReactの勉強会', null, p('q', 'React', 'React')],
  [
    'positive-online',
    'オンラインでGoの勉強会',
    { category: 'meetup', format: 'online', tag: 'go' },
  ],
  [
    'positive-support',
    '関西で学生支援ありのカンファレンス',
    { category: 'conference', region: 'kansai', support: 'yes' },
  ],
  [
    'positive-city-alias',
    '神戸の技術会議',
    { category: 'conference', prefecture: '兵庫県' },
    p('prefecture', '兵庫県', '神戸'),
    p('category', 'conference', '技術会議'),
  ],
  [
    'positive-audience-alias',
    'ビギナー歓迎の輪読会',
    { category: 'meetup', audience: 'beginner' },
    p('audience', 'beginner', 'ビギナー歓迎'),
    p('category', 'meetup', '輪読会'),
  ],
];
const choose = (r) =>
  r.status === 'ready' ? r.args : r.completion?.canConfirm ? r.completion.args : null;
const norm = (args) => (args ? Object.fromEntries(Object.entries(args).sort()) : null);
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const percentile = (samples, p) =>
  Math.round(samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * p) - 1] * 100) / 100;

test('independent synthetic holdout: user POST confirmation, risky conditions stay unconfirmed', async () => {
  const totals = Object.fromEntries(
    ['rules', 'deterministic', 'mock'].map((key) => [
      key,
      { positiveExact: 0, positiveTotal: 0, unsafeLinks: 0, unsafeTotal: 0, time: [] },
    ]),
  );
  let modelCalls = 0;
  for (const [id, query, oracle, ...proposals] of rows) {
    const env = {
      CATALOG_ENABLED: 'true',
      NATURAL_SEARCH_ENABLED: 'true',
      PUBLIC_INDEXABLE: 'false',
      PUBLIC_SITE_URL: 'https://fixture.example.net/',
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
          return { response: { proposals, question: 'none' } };
        },
      },
      EVENTS_DB: {
        prepare() {
          throw Error('preview must not read catalog');
        },
      },
    };
    for (const mode of Object.keys(totals)) {
      const t = performance.now();
      const r =
        mode === 'rules'
          ? interpret(query)
          : await interpretForNaturalSearch(query, env, { consent: mode === 'mock' });
      const actual = choose(r);
      const stat = totals[mode];
      stat.time.push(performance.now() - t);
      if (oracle) {
        stat.positiveTotal++;
        if (same(actual, oracle)) stat.positiveExact++;
      } else {
        stat.unsafeTotal++;
        if (actual) stat.unsafeLinks++;
      }
      if (mode !== 'rules') {
        const request = new Request('https://fixture.example.net/events/ai/', {
          method: 'POST',
          headers: {
            Origin: 'https://fixture.example.net',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ query, ...(mode === 'mock' ? { aiCompletion: '1' } : {}) }),
        });
        const response = await naturalSearchPage(request, env);
        assert.equal(response.status, 200, id);
        const markup = await response.text();
        const links = [...markup.matchAll(/class="cta" href="\/events\/\?([^\"]+)"/g)];
        assert.equal(links.length, actual ? 1 : 0, id + ':' + mode);
        if (!oracle) assert.equal(links.length, 0, id);
        if (actual) {
          const filters = Object.fromEntries(
            new URLSearchParams(links[0][1].replaceAll('&amp;', '&')),
          );
          assert.ok(same(filters, { country: 'JP', ...actual }), id);
        }
      }
      if (!oracle) assert.equal(actual, null, id + ':' + mode);
      if (oracle && mode === 'mock') assert.ok(same(actual, oracle), id);
    }
  }
  const report = Object.fromEntries(
    Object.entries(totals).map(([mode, { time, ...s }]) => [
      mode,
      { ...s, p50Ms: percentile(time, 0.5), p95Ms: percentile(time, 0.95) },
    ]),
  );
  console.log(
    'Independent holdout (in-process interpretation, mock only):',
    JSON.stringify({ ...report, mockCallsIncludingPreview: modelCalls }),
  );
});
