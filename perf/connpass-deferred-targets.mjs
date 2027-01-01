// Current production target lookup versus advisory SELECT, disposable local D1 only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getPlatformProxy } from 'wrangler';
import { discovery } from '../shared/discovery/candidates.mjs';
import { pollConnpass } from '../workers/discovery/connpass.mjs';

const path = await mkdtemp(join(tmpdir(), 'connpass-deferred-'));
const configPath = resolve('workers/discovery/wrangler.example.toml');
let proxy;
let now = Date.parse('2027-01-01T23:50:00Z');
const quota = { intervalMs: 3600000, dailyLimit: 24 };
const summaries = [];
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
      path,
      '--config',
      configPath,
    ],
    { stdio: 'inherit', env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } },
  );
  proxy = await getPlatformProxy({ configPath, persist: { path: join(path, 'v3') } });
  const db = proxy.env.EVENTS_DB;
  let rows = [];
  function instrument(target) {
    return {
      withSession: (mode) =>
        instrument(typeof target.withSession === 'function' ? target.withSession(mode) : target),
      prepare: (sql) => ({
        bind: (...args) => {
          const run = async () => {
            const result = await target
              .prepare(sql)
              .bind(...args)
              .all();
            rows.push(result.meta.rows_read);
            return result;
          };
          return { all: run, first: async () => (await run()).results[0] ?? null };
        },
      }),
    };
  }
  let service = discovery(instrument(db), { enabled: true, clock: () => now });
  assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
  // No URL, no reserve, even when due.
  const env = { CONNPASS_API_ENABLED: 'true', CONNPASS_API_KEY: 'synthetic' };
  const request = () => assert.fail('no real provider calls allowed');
  assert.equal(
    (await pollConnpass(service, env, { request, clock: () => now })).status,
    'no_shared_urls',
  );
  assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
  assert.equal((await service.reserveProviderRequest('connpass', quota)).reserved, true);
  const sample = async (fn) => {
    const timings = [],
      reads = [];
    for (let i = 0; i < 5; i++) {
      rows = [];
      const start = performance.now();
      await fn();
      timings.push(performance.now() - start);
      assert.ok(rows.every(Number.isFinite));
      reads.push(rows.reduce((a, b) => a + b, 0));
    }
    return {
      rows_read_p95: Math.max(...reads),
      p50_ms: Number(timings.sort((a, b) => a - b)[2].toFixed(2)),
      p95_ms: Number(Math.max(...timings).toFixed(2)),
    };
  };
  let seeded = 0;
  for (const size of [100, 1000, 10000]) {
    await db
      .prepare(
        "WITH RECURSIVE nums(n) AS (SELECT ? UNION ALL SELECT n+1 FROM nums WHERE n<?) INSERT INTO community_shared_urls(canonical_url,first_shared_at) SELECT 'https://connpass.com/event/'||CAST(n AS INTEGER)||'/',? FROM nums",
      )
      .bind(seeded + 1, size, new Date(now).toISOString())
      .run();
    seeded = size;
    const count = await db.prepare('SELECT count(*) AS n FROM community_shared_urls').first();
    assert.equal(count.n, size);
    // Cron ticks create fresh primary sessions after new share writes.
    service = discovery(instrument(db), { enabled: true, clock: () => now });
    assert.equal((await service.sharedConnpassEventIds()).length, 100);
    const before = await sample(async () => {
      assert.equal((await service.sharedConnpassEventIds()).length, 100);
      assert.equal((await service.reserveProviderRequest('connpass', quota)).reserved, false);
    });
    const after = await sample(async () => {
      assert.deepEqual(await pollConnpass(service, env, { request, clock: () => now }), {
        status: 'deferred',
        reason: 'interval',
      });
    });
    assert.ok(after.rows_read_p95 < before.rows_read_p95);
    summaries.push({ size, before, after });
    console.log(JSON.stringify(summaries.at(-1)));
  }
  // Midnight does not clear an interval/backoff; once due, atomic reserve still wins races.
  now += 20 * 60000;
  assert.deepEqual(await service.providerRequestDue('connpass', quota), {
    due: false,
    reason: 'interval',
  });
  now += 40 * 60000;
  assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
  assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
  const race = await Promise.all([
    service.reserveProviderRequest('connpass', quota),
    service.reserveProviderRequest('connpass', quota),
  ]);
  assert.equal(race.filter((x) => x.reserved).length, 1);
  const row = await db
    .prepare('SELECT day,requests FROM discovery_provider_limits WHERE provider=?')
    .bind('connpass')
    .first();
  assert.deepEqual(row, { day: '2027-01-02', requests: 1 });
} finally {
  await proxy?.dispose();
  await rm(path, { recursive: true, force: true });
}
