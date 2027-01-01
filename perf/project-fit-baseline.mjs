// Bounded, synthetic local D1 query-cost diagnostic. No network/production bindings.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { catalog } from '../shared/catalog/repository.mjs';
import { createLocalFixture } from './local-site-api-fixture.mjs';
const sizes = (process.env.PERF_ROWS || '100,1000').split(',').map(Number);
assert.ok(sizes.length > 0 && sizes.length <= 2 && sizes.every((n) => [100, 1000].includes(n)));
assert.equal(new Set(sizes).size, sizes.length);
const repeats = 5;
const p95 = (a) => [...a].sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1];
for (const size of sizes) {
  // Existing Site benchmark fixtures deliberately leave country unknown;
  // MCP requires confirmed JP. Opt in only for this separate diagnostic.
  const fixture = await createLocalFixture(size, { country: 'JP' });
  try {
    const db = fixture.proxy.env.EVENTS_DB;
    const observed = [];
    const instrument = (target) => ({
      withSession: (mode) =>
        instrument(typeof target.withSession === 'function' ? target.withSession(mode) : target),
      prepare: (sql) => ({
        bind: (...args) => ({
          all: async () => {
            assert.match(sql, /^SELECT /);
            const result = await target
              .prepare(sql)
              .bind(...args)
              .all();
            observed.push({ sql, args, meta: result.meta });
            return result;
          },
        }),
      }),
    });
    const reader = catalog(instrument(db), { communityOnly: true });
    const base = { country: 'JP', limit: 6, now: Date.now() };
    const cases = {
      ordinary_go: { tag: 'go' },
      ordinary_all: {},
      project_one: { projectTags: ['go'] },
      project_three: { projectTags: ['go', 'typescript', 'web'] },
      project_hard_filter: { projectTags: ['go', 'typescript', 'web'], category: 'conference' },
      project_no_match: { projectTags: ['typescript'] },
    };
    const results = {};
    for (const [name, opts] of Object.entries(cases)) {
      observed.length = 0;
      const warm = await reader.list({ ...base, ...opts });
      assert.equal(observed.length, 1);
      assert.equal(warm.length, name === 'project_no_match' ? 0 : 6);
      const query = observed[0];
      const plan = await db
        .prepare('EXPLAIN QUERY PLAN ' + query.sql)
        .bind(...query.args)
        .all();
      const reads = [],
        dbMs = [],
        wallMs = [];
      for (let i = 0; i < repeats; i++) {
        observed.length = 0;
        const start = performance.now();
        const rows = await reader.list({ ...base, ...opts });
        wallMs.push(performance.now() - start);
        assert.equal(observed.length, 1);
        assert.deepEqual(
          rows.map((e) => e.slug),
          warm.map((e) => e.slug),
        );
        const meta = observed[0].meta;
        assert.ok(Number.isFinite(meta?.rows_read) && Number.isFinite(meta?.duration));
        reads.push(meta.rows_read);
        dbMs.push(meta.duration);
      }
      results[name] = warm.map((e) => e.slug);
      console.log(
        JSON.stringify({
          kind: 'project-fit-local-d1',
          size,
          case: name,
          repeats,
          returned: warm.length,
          rows_read_p95: p95(reads),
          db_duration_p95_ms: p95(dbMs),
          wall_p95_ms: Math.round(p95(wallMs) * 100) / 100,
          query_plan: plan.results.map((x) => x.detail),
        }),
      );
    }
    assert.deepEqual(results.project_one, results['ordinary_go']);
    assert.deepEqual(results.project_three, results.ordinary_all);
    assert.deepEqual(results.project_hard_filter, results['ordinary_go']);
    assert.equal(results.project_no_match.length, 0);
  } finally {
    await fixture.proxy.dispose();
    await rm(fixture.persist, { recursive: true, force: true });
  }
}
