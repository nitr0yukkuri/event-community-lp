import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { InputError } from '../shared/catalog/domain.mjs';
import { catalog } from '../shared/catalog/repository.mjs';
import { occurrenceAction, occurrenceStatus } from '../shared/catalog/occurrence-grants.mjs';
import { listApi, listPage, naturalSearchPage } from '../shared/site/catalog-web.mjs';
import { catalogAction } from '../workers/publisher/member-catalog.mjs';
import { validateSearch } from '../shared/search/contract.mjs';
import { ROLE_HINTS, REGION_GROUPS, FACET_LABELS } from '../shared/catalog/facets.mjs';
const schema = readdirSync(new URL('../migrations/', import.meta.url))
  .filter((f) => /^\d+.*\.sql$/.test(f))
  .sort()
  .map((f) => readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'))
  .join('\n');
function database({ syntheticShared = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(schema);
  // Legacy tests use synthetic Discord-shared fixtures. Boundary tests disable this fixture-only trigger.
  if (syntheticShared)
    sqlite.exec(
      "CREATE TEMP TRIGGER fixture_shared AFTER INSERT ON event_revisions BEGIN INSERT OR IGNORE INTO community_shared_urls VALUES(json_extract(NEW.payload,'$.url'),NEW.created_at); END;",
    );
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          const statement = sqlite.prepare(sql);
          return {
            first: async () => statement.get(...args) ?? null,
            all: async () => ({ results: statement.all(...args) }),
            run: async () => ({ meta: { changes: statement.run(...args).changes } }),
            runSync: () => ({ meta: { changes: statement.run(...args).changes } }),
          };
        },
      };
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const result = stmts.map((s) => s.runSync());
        sqlite.exec('COMMIT');
        return result;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    withSession() {
      return db;
    },
  };
  return { db, sqlite };
}
const fixture = (changes = {}) => ({
  name: 'Synthetic conference',
  url: 'https://events.example.net/conference',
  start: '2090-01-20T10:00+09:00',
  end: '2090-01-20T18:00+09:00',
  category: 'conference',
  format: 'offline',
  location: '大阪府',
  description: 'Synthetic description for testing',
  venue_name: 'Test Venue',
  street_address: '1-2-3',
  address_locality: '大阪市',
  address_region: '大阪府',
  address_country: 'JP',
  public_access: 'yes',
  listing_permission: 'yes',
  technical_relevance: 'yes',
  source_checked_at: '2025-01-01T10:00+09:00',
  support: 'yes',
  support_url: 'https://events.example.net/support',
  support_deadline: '2089-12-20T23:59+09:00',
  registration: 'open',
  ...changes,
});
const actor = '123456789012345678';
let id = 0;
const context = () => ({
  operationId: String(223456789012345678n + BigInt(++id)),
  actorId: actor,
  capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
});
const envFor = (db) => ({
  EVENTS_DB: db,
  CATALOG_ENABLED: 'true',
  PUBLIC_SITE_URL: 'https://community.example.net/',
  PUBLIC_INDEXABLE: 'true',
  PUBLIC_DISCORD_INVITE_CODE: 'test-code',
});
import { evidenceKeys } from '../shared/catalog/review.mjs';
const evidence = (e) =>
  Object.fromEntries(
    evidenceKeys(e).map((k) => [
      k,
      {
        url: k.startsWith('scholarship_programs.')
          ? e.scholarship_programs.find((p) => 'scholarship_programs.' + p.id === k).url
          : k.startsWith('support') && e.support_url
            ? e.support_url
            : e.url,
        checked_at: e.source_checked_at,
      },
    ]),
  );
const approve = async (c, slug, version, ctx) => {
  const v = await c.preview(slug);
  if (v.version !== version) throw new InputError('version');
  await c.confirmReview(slug, version, v.event, ctx, evidence(v.event));
  return c.action('approve', slug, version, ctx);
};
const req = (path) => new Request('https://community.example.net' + path);

test('canonical roles, Web/manual and Discord combined filters query only approved shared events before pagination', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const c = catalog(db),
      env = { ...envFor(db), NATURAL_SEARCH_ENABLED: 'true' };
    const create = async (name, changes, shared = true, publicVersion = true) => {
      const url = 'https://events.example.net/' + name;
      const v = await c.add(
        fixture({ name, url, category: 'meetup', tags: ['azure'], ...changes }),
        context(),
      );
      if (shared)
        sqlite
          .prepare('INSERT INTO community_shared_urls(canonical_url, first_shared_at) VALUES (?,?)')
          .run(url, new Date().toISOString());
      if (publicVersion) {
        await approve(c, v.slug, 1, context());
        if (shared) {
          const ctx = context(),
            state = await occurrenceStatus(db, v.slug, ctx);
          await occurrenceAction(
            db,
            {
              action: 'grant',
              slug: v.slug,
              version: state.published_version,
              publishedAt: state.published_at,
              priorSequence: state.sequence,
            },
            ctx,
          );
        }
      }
      return v;
    };
    await create('osaka-azure', {}, true, true);
    await create('kyoto-sre', { address_region: '京都府', format: 'hybrid', tags: ['sre'] });
    await create('bad-topic', { tags: ['frontend'] });
    await create('wrong-region', { address_region: '東京都' });
    await create('online', { format: 'online' });
    await create('foreign', { address_region: 'California', address_country: 'US' });
    await create('unverified-country', { address_region: '', address_country: null });
    // The exact Osaka prefecture alone must not bypass the explicit JP country
    // condition in Discord or the domestic natural-language/MCP search.
    await create('osaka-country-unconfirmed', { address_region: '大阪府', address_country: null });
    await create('draft', {}, true, false);
    await create('not-shared', {}, false, true);
    for (const [region, prefe] of Object.entries(REGION_GROUPS)) {
      if (region === 'kansai') continue;
      await create('test-' + region, { address_region: prefe[0] });
    }
    const get = async (query) => {
      const r = await listApi(req('/api/events?' + query), env);
      assert.equal(r.status, 200, query);
      return r.json();
    };
    const combined = 'category=meetup&region=kansai&topic=infrastructure';
    const payload = await get(combined);
    assert.deepEqual(payload.events.map((e) => e.name).sort(), ['kyoto-sre', 'osaka-azure']);
    assert.equal((await get(combined + '&format=hybrid')).events[0].name, 'kyoto-sre');
    assert.deepEqual(
      (await get(combined + '&country=JP')).events.map((e) => e.slug).sort(),
      payload.events.map((e) => e.slug).sort(),
    );
    assert.ok((await get('')).events.some((e) => e.name === 'osaka-country-unconfirmed'));
    assert.ok(
      !(await get('prefecture=' + encodeURIComponent('大阪府'))).events.some(
        (e) => e.name === 'osaka-country-unconfirmed',
      ),
    );
    assert.deepEqual(
      (await get('region=overseas')).events.map((e) => e.name),
      ['foreign'],
    );
    for (const region of Object.keys(REGION_GROUPS).filter((x) => x !== 'kansai')) {
      assert.ok((await get('region=' + region)).events.some((e) => e.name === 'test-' + region));
    }
    for (const invalid of [
      'region=overseas&country=JP',
      'region=kansai&format=online',
      'region=tokai&prefecture=' + encodeURIComponent('大阪府'),
      'topic=unknown',
      'region=not-a-region',
    ])
      assert.equal((await listApi(req('/api/events?' + invalid), env)).status, 400, invalid);
    assert.throws(() => validateSearch({ region: 'overseas' }));
    assert.equal(validateSearch({ region: 'kanto', topic: 'infrastructure' }).country, 'JP');

    const interaction = {
      type: 2,
      member: { roles: [] },
      data: {
        type: 1,
        name: 'events',
        options: [
          { name: 'category', type: 3, value: 'meetup' },
          { name: 'region', type: 3, value: 'kansai' },
          { name: 'topic', type: 3, value: 'infrastructure' },
        ],
      },
    };
    const display = await catalogAction(
      interaction,
      env,
    )(async (url) => listApi(new Request(url), env));
    assert.equal(display.embeds[0].fields.length, 2);
    assert.match(display.embeds[0].description, /関西/);
    assert.match(display.embeds[0].description, /インフラ・クラウド/);
    const web = await (await listPage(req('/events/?' + combined), env)).text();
    assert.match(web, /osaka-azure/);
    assert.match(web, /kyoto-sre/);
    assert.doesNotMatch(web, /bad-topic|wrong-region|not-shared/);
    assert.match(web, /name="topic"/);
    assert.match(web, /name="region"/);
    assert.ok(web.indexOf('osaka-azure') < web.indexOf('action="/events/ai/"'));
    const initial = await (await listPage(req('/events/'), env)).text();
    assert.ok(initial.indexOf('action="/events/ai/"') < initial.indexOf('name="topic"'));
    const disabled = await (
      await listPage(req('/events/'), { ...env, NATURAL_SEARCH_ENABLED: 'false' })
    ).text();
    assert.doesNotMatch(disabled, /action="\/events\/ai\//);
    const post = new Request('https://community.example.net/events/ai/', {
      method: 'POST',
      headers: {
        Origin: 'https://community.example.net',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ query: '関西でインフラの勉強会' }),
    });
    const preview = await (await naturalSearchPage(post, env)).text();
    assert.match(preview, /region=kansai/);
    assert.match(preview, /topic=infrastructure/);
    assert.match(preview, /この条件で検索する/);
    assert.match(preview, /LLMは使用しません/);
    const confirmedLink = preview
      .match(/href="([^"]+)">この条件で検索する/)[1]
      .replaceAll('&amp;', '&');
    const naturalResults = await get(
      new URL(confirmedLink, 'https://community.example.net').searchParams.toString(),
    );
    assert.deepEqual(
      naturalResults.events.map((e) => e.slug).sort(),
      payload.events.map((e) => e.slug).sort(),
    );
    assert.ok(!naturalResults.events.some((e) => e.name === 'osaka-country-unconfirmed'));
    assert.ok(
      !display.embeds[0].fields.some((field) =>
        JSON.stringify(field).includes('osaka-country-unconfirmed'),
      ),
    );

    // Strict API stays 400, while the HTML form preserves the specific submitted
    // values (including the natural search country) without querying any data.
    for (const [query, message] of [
      ['region=overseas&country=JP&topic=infrastructure', /海外と日本/],
      ['region=kansai&format=online&topic=infrastructure', /オンライン専用と現地開催/],
      [
        'region=kanto&prefecture=' + encodeURIComponent('大阪府') + '&topic=infrastructure',
        /地域と都道府県が一致していません/,
      ],
    ]) {
      const bad = await listPage(req('/events/?' + query), {
        ...env,
        EVENTS_DB: {
          prepare() {
            throw new Error('invalid form must not query DB');
          },
        },
      });
      assert.equal(bad.status, 400, query);
      assert.match(bad.headers.get('X-Robots-Tag'), /noindex/);
      const body = await bad.text();
      assert.match(body, message);
      assert.match(body, /入力は保持しました/);
      for (const [key, value] of new URLSearchParams(query))
        assert.ok(body.includes('value="' + value + '" selected'), key + '=' + value);
      assert.equal((await listApi(req('/api/events?' + query), env)).status, 400);
    }
    // A completion from the same user-facing POST must only propose conditions,
    // never query or generate events. Clicking its structured link produces
    // the existing public shared results, including strict country scope.
    const completionEnv = {
      ...env,
      LLM_INTENT_ENABLED: 'true',
      LLM_COMPLETION_ENABLED: 'true',
      ACK_LLM_COMPLETION_PRIVACY: 'true',
      LLM_COMPLETION_DAILY_LIMIT: '1',
      LLM_RATE_LIMIT: { limit: async () => ({ success: true }) },
      LLM_COMPLETION_BUDGET_DB: {
        prepare: () => ({ bind: () => ({ first: async () => ({ calls: 1 }) }) }),
      },
      AI: {
        run: async () => ({
          response: {
            proposals: [{ field: 'category', value: 'meetup', evidence: 'ミートアップ' }],
            question: 'none',
          },
        }),
      },
    };
    const completionResponse = await naturalSearchPage(
      new Request('https://community.example.net/events/ai/', {
        method: 'POST',
        headers: {
          Origin: 'https://community.example.net',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query: '関西でインフラのミートアップ', aiCompletion: '1' }),
      }),
      completionEnv,
    );
    const completionHtml = await completionResponse.text();
    assert.match(completionHtml, /AIの補完候補（未確定）/);
    const completionLink = completionHtml
      .match(/href="([^"]+)">AI候補を採用して検索する/)[1]
      .replaceAll('&amp;', '&');
    const completionResult = await get(
      new URL(completionLink, 'https://community.example.net').searchParams.toString(),
    );
    assert.deepEqual(
      completionResult.events.map((e) => e.slug).sort(),
      payload.events.map((e) => e.slug).sort(),
    );
    const completionWeb = await (await listPage(req(completionLink), env)).text();
    assert.match(completionWeb, /osaka-azure/);
    assert.match(completionWeb, /kyoto-sre/);
    assert.doesNotMatch(completionWeb, /osaka-country-unconfirmed|not-shared|wrong-region/);
    assert.deepEqual(Object.keys(FACET_LABELS.region).length, 9);
    assert.equal(ROLE_HINTS.length, 19);

    // Add a large matching result set; filters must be applied inside SQL before slicing.
    for (let i = 0; i < 30; i++)
      await create('matching-' + i, { address_region: '大阪府', tags: ['cloud'] });
    const first = await get(combined),
      second = await get(combined + '&page=2');
    assert.equal(first.events.length, 30);
    assert.equal(first.hasNext, true);
    assert.equal(second.events.length, 2);
    assert.equal(second.hasNext, false);
    assert.equal(new Set([...first.events, ...second.events].map((e) => e.slug)).size, 32);
  } finally {
    sqlite.close();
  }
});
