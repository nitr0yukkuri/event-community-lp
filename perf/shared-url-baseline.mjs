import { grantFixture } from '../tests/fixtures/occurrence-grant.mjs';
// Disposable local workerd only. Never connect to remote D1.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep, basename } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getPlatformProxy } from 'wrangler';
import { handleWeb } from '../workers/web/index.mjs';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';

const sizes = (process.env.PERF_ROWS || '100,1000').split(',').map(Number);
const repeats = Number(process.env.PERF_REPEATS || 20);
assert.ok(
  sizes.length &&
    sizes.every((n, i) => Number.isInteger(n) && n > 0 && n <= 10000 && (!i || n > sizes[i - 1])),
);
assert.ok(Number.isInteger(repeats) && repeats >= 3 && repeats <= 100);
const persist = await mkdtemp(join(tmpdir(), 'event-perf-d1-'));
const configPath = resolve('workers/discovery/wrangler.example.toml');
let proxy;
let seq = 0;
const ctx = () => ({
  actorId: '123456789012345678',
  operationId: String(223456789012345678n + BigInt(++seq)),
  capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
});
const now = Date.now();
const checkedAt = new Date(now - 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const dateAt = (i, h) =>
  new Date(Date.UTC(2090, 0, 1 + (i % 365), h)).toISOString().replace(/\.\d{3}Z$/, 'Z');
const percentile = (samples, p) =>
  [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1];
const round = (x) => Math.round(x * 100) / 100;
try {
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      'd1',
      'migrations',
      'apply',
      'EVENTS_DB',
      '--local',
      '--persist-to',
      persist,
      '--config',
      configPath,
    ],
    {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  proxy = await getPlatformProxy({ configPath, persist: { path: join(persist, 'v3') } });
  const db = proxy.env.EVENTS_DB;
  const writer = catalog(db);
  const variant = process.env.PERF_COMPARE === '1';
  const compact = process.env.PERF_COMPACT_WINDOWS === '1';
  assert.ok(!compact || !variant, 'Compact benchmark requires the current grant projection');
  // Keep the old view explicit so comparison remains reproducible after 0016.
  await db
    .prepare(
      `CREATE VIEW perf_community_legacy AS
    SELECT p.* FROM public_events p JOIN events e ON e.slug=p.slug
    JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
    JOIN community_shared_urls s ON r.identity_key=s.canonical_url || char(10) || r.start_at`,
    )
    .run();
  // Local experimental view: keep the original identity equality as a guard.
  // The extra equality gives SQLite an indexed canonical_url lookup.
  await db
    .prepare(
      `CREATE VIEW perf_community_indexed AS
    SELECT p.* FROM public_events p
    JOIN events e ON e.slug=p.slug
    JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
    JOIN community_shared_urls s ON s.canonical_url=substr(r.identity_key,1,length(r.identity_key)-length(r.start_at)-1)
      AND r.identity_key=s.canonical_url || char(10) || r.start_at`,
    )
    .run();
  const observed = [];
  function instrument(target) {
    return {
      withSession: (mode) =>
        instrument(typeof target.withSession === 'function' ? target.withSession(mode) : target),
      prepare: (sql) => {
        const measuredSql = variant
          ? sql.replace(/\bcommunity_events\b/g, 'perf_community_legacy')
          : sql;
        return {
          bind: (...args) => ({
            all: async () => {
              const result = await target
                .prepare(measuredSql)
                .bind(...args)
                .all();
              observed.push({ sql: measuredSql, args, meta: result.meta });
              return result;
            },
          }),
        };
      },
    };
  }
  const reader = catalog(instrument(db), { communityOnly: true });
  const cases = {
    upcoming: { limit: 31 },
    category: { category: 'conference', limit: 31 },
    tag: { tag: 'go', limit: 31 },
    keyword: { q: 'Go', limit: 31 },
    noMatch: { q: 'not-found-synthetic', limit: 31 },
    combined: { category: 'conference', tag: 'go', q: 'Go', limit: 31 },
    deadline: { sort: 'deadline', limit: 31 },
    deepPage: { offset: 270, limit: 31 },
    ...(compact
      ? {
          five: { limit: 6 },
          page2five: { limit: 6, offset: 5 },
          page6five: { limit: 6, offset: 25 },
          tagfive: { tag: 'go', limit: 6 },
          deadlinefive: { sort: 'deadline', limit: 6 },
          nomatchfive: { q: 'not-found-synthetic', limit: 6 },
          deepPagefive: { offset: 270, limit: 6 },
        }
      : {}),
  };
  let seeded = 0;
  for (const size of sizes) {
    for (; seeded < size; seeded++) {
      const go = seeded % 2 === 0;
      const event = {
        name: (go ? 'Go' : 'Web') + ' synthetic event ' + seeded,
        url: 'https://events.example.net/perf/' + seeded,
        start: dateAt(seeded, 1),
        end: dateAt(seeded, 9),
        deadline: dateAt(seeded, 0),
        category: go ? 'conference' : 'meetup',
        format: 'online',
        description: 'Synthetic benchmark data only',
        tags: go ? ['go'] : [],
        public_access: 'yes',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        source_checked_at: checkedAt,
      };
      const added = await writer.add(event, ctx());
      const reviewCtx = ctx();
      const snapshot = (await writer.preview(added.slug)).event;
      await writer.confirmReview(
        added.slug,
        1,
        snapshot,
        reviewCtx,
        Object.fromEntries(
          evidenceKeys(snapshot).map((k) => [
            k,
            { url: snapshot.url, checked_at: snapshot.source_checked_at },
          ]),
        ),
      );
      await writer.action('approve', added.slug, 1, reviewCtx);
      await db
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .bind(event.url, checkedAt)
        .run();
      await grantFixture(db, added.slug, ctx());
    }
    const logs = [];
    const env = {
      EVENTS_DB: db,
      CATALOG_ENABLED: 'true',
      PUBLIC_INDEXABLE: 'true',
      PUBLIC_SITE_URL: 'https://community.example.net',
      PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
      PERF_METRICS: 'true',
      ASSETS: { fetch: async () => new Response('static') },
    };
    const response = await handleWeb(
      new Request('https://community.example.net/api/events?tag=go'),
      env,
      (x) => logs.push(JSON.parse(x)),
    );
    assert.equal(response.status, 200);
    assert.ok((await response.json()).events.length > 0);
    assert.equal(logs[0].route, 'list_api');
    assert.ok(logs[0].db_calls >= 1);
    assert.ok(logs[0].db_rows_read > 0);
    console.log(JSON.stringify({ ...logs[0], kind: 'local-web-adapter-contract', size }));
    if (variant) {
      await db.batch([
        db.prepare('DROP TABLE IF EXISTS perf_public_tags'),
        db.prepare('DROP TABLE IF EXISTS perf_read_events'),
        db.prepare('CREATE TABLE perf_read_events AS SELECT * FROM perf_community_indexed'),
        db.prepare('CREATE UNIQUE INDEX perf_slug ON perf_read_events(slug)'),
        db.prepare('CREATE INDEX perf_start ON perf_read_events(start_at,slug)'),
        db.prepare('CREATE INDEX perf_category_start ON perf_read_events(category,start_at,slug)'),
        db.prepare('CREATE INDEX perf_deadline ON perf_read_events(deadline_at,slug)'),
        db.prepare(
          "CREATE INDEX perf_end ON perf_read_events(coalesce(json_extract(payload,'$.end_at'),start_at))",
        ),
        db.prepare(
          "CREATE TABLE perf_public_tags AS SELECT e.slug,j.value AS tag FROM perf_read_events e,json_each(e.payload,'$.tags') j",
        ),
        db.prepare('CREATE UNIQUE INDEX perf_tag_slug ON perf_public_tags(tag,slug)'),
      ]);
    }
    for (const [name, opts] of Object.entries(cases)) {
      observed.length = 0;
      const warmup = await reader.list({ ...opts, now });
      const query = observed.at(-1);
      assert.ok(query, 'Expected production repository SQL');
      const plan = await db
        .prepare('EXPLAIN QUERY PLAN ' + query.sql)
        .bind(...query.args)
        .all();
      const durations = [],
        rowsRead = [],
        durationsDb = [];
      for (let n = 0; n < repeats; n++) {
        observed.length = 0;
        const t = performance.now();
        const rows = await reader.list({ ...opts, now });
        durations.push(performance.now() - t);
        assert.equal(rows.length, warmup.length);
        if (name === 'noMatch') assert.equal(rows.length, 0);
        if (name === 'upcoming') assert.equal(rows.length, Math.min(size, 31));
        const meta = observed.at(-1)?.meta;
        if (Number.isFinite(meta?.rows_read)) rowsRead.push(meta.rows_read);
        if (Number.isFinite(meta?.duration)) durationsDb.push(meta.duration);
      }
      const baseline = {
        kind: 'local-workerd',
        size,
        case: name,
        repeats,
        returned: warmup.length,
        p50_ms: round(percentile(durations, 0.5)),
        p95_ms: round(percentile(durations, 0.95)),
        p99_ms: round(percentile(durations, 0.99)),
        rows_read_p95: rowsRead.length ? percentile(rowsRead, 0.95) : null,
        db_duration_p95_ms: durationsDb.length ? round(percentile(durationsDb, 0.95)) : null,
        query_plan: (plan.results ?? []).map((x) => x.detail),
      };
      console.log(JSON.stringify({ ...baseline, variant: variant ? 'legacy' : 'current' }));
      if (variant) {
        const indexedSql = query.sql.replace(
          /\bperf_community_legacy\b/g,
          'perf_community_indexed',
        );
        const originalRows = await db
          .prepare(query.sql)
          .bind(...query.args)
          .all();
        const indexedRows = await db
          .prepare(indexedSql)
          .bind(...query.args)
          .all();
        assert.deepEqual(
          indexedRows.results,
          originalRows.results,
          'Indexed view must preserve result rows and order',
        );
        const indexedPlan = await db
          .prepare('EXPLAIN QUERY PLAN ' + indexedSql)
          .bind(...query.args)
          .all();
        const indexedTimes = [],
          indexedReads = [];
        for (let i = 0; i < repeats; i++) {
          const t = performance.now(),
            result = await db
              .prepare(indexedSql)
              .bind(...query.args)
              .all();
          indexedTimes.push(performance.now() - t);
          assert.deepEqual(result.results, originalRows.results);
          if (Number.isFinite(result.meta?.rows_read)) indexedReads.push(result.meta.rows_read);
        }
        console.log(
          JSON.stringify({
            kind: 'local-workerd-indexed-view',
            size,
            case: name,
            repeats,
            p95_ms: round(percentile(indexedTimes, 0.95)),
            rows_read_p95: indexedReads.length ? percentile(indexedReads, 0.95) : null,
            plan: (indexedPlan.results ?? []).map((x) => x.detail),
            equivalent: true,
          }),
        );
        const sql = query.sql
          .replace(/\bperf_community_legacy\b/g, 'perf_read_events')
          .replace(
            /EXISTS\(SELECT 1 FROM json_each\(payload,'\$\.tags'\) WHERE value IN \((\?(?:,\?)*)\)\)/g,
            'EXISTS(SELECT 1 FROM perf_public_tags t WHERE t.slug=perf_read_events.slug AND t.tag IN ($1))',
          );
        const original = await db
          .prepare(query.sql)
          .bind(...query.args)
          .all();
        const candidate = await db
          .prepare(sql)
          .bind(...query.args)
          .all();
        assert.deepEqual(
          candidate.results,
          original.results,
          'Read Model must preserve result rows and order',
        );
        const plan2 = await db
          .prepare('EXPLAIN QUERY PLAN ' + sql)
          .bind(...query.args)
          .all();
        const baselineSql = [],
          candidateSql = [],
          baseReads = [],
          candidateReads = [];
        for (let i = 0; i < repeats; i++) {
          for (const [q, times, reads] of i % 2 === 0
            ? [
                [query.sql, baselineSql, baseReads],
                [sql, candidateSql, candidateReads],
              ]
            : [
                [sql, candidateSql, candidateReads],
                [query.sql, baselineSql, baseReads],
              ]) {
            const t = performance.now();
            const result = await db
              .prepare(q)
              .bind(...query.args)
              .all();
            times.push(performance.now() - t);
            assert.deepEqual(result.results, original.results);
            if (Number.isFinite(result.meta?.rows_read)) reads.push(result.meta.rows_read);
          }
        }
        console.log(
          JSON.stringify({
            kind: 'local-workerd-sql-comparison',
            size,
            case: name,
            repeats,
            current_p95_ms: round(percentile(baselineSql, 0.95)),
            read_model_p95_ms: round(percentile(candidateSql, 0.95)),
            current_rows_read_p95: baseReads.length ? percentile(baseReads, 0.95) : null,
            read_model_rows_read_p95: candidateReads.length
              ? percentile(candidateReads, 0.95)
              : null,
            read_model_plan: (plan2.results ?? []).map((x) => x.detail),
            equivalent: true,
          }),
        );
      }
    }
  }
} finally {
  try {
    await proxy?.dispose();
  } finally {
    const target = resolve(persist),
      root = resolve(tmpdir());
    assert.ok(target.startsWith(root + sep) && basename(target).startsWith('event-perf-d1-'));
    await rm(target, { recursive: true, force: true });
  }
}
