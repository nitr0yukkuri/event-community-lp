// Actual local D1 atomic counter; separate synthetic DB, no remote calls.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { reserveCompletion } from '../shared/search/completion-budget.mjs';
const persist = await mkdtemp(join(tmpdir(), 'completion-budget-d1-'));
const configPath = join(persist, 'wrangler.json');
let proxy;
try {
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'completion-budget-local-test',
      compatibility_date: '2026-12-10',
      d1_databases: [
        {
          binding: 'LLM_COMPLETION_BUDGET_DB',
          database_name: 'completion-budget-local-test',
          database_id: '00000000-0000-0000-0000-000000000001',
        },
      ],
    }),
  );
  proxy = await getPlatformProxy({ configPath, persist: { path: join(persist, 'state') } });
  const db = proxy.env.LLM_COMPLETION_BUDGET_DB;
  const migration = await readFile(
    resolve('config/search-completion-budget/0001_budget.sql'),
    'utf8',
  );
  await db
    .prepare(
      migration
        .split('\n')
        .filter((line) => !line.startsWith('--'))
        .join(' '),
    )
    .run();
  const env = { LLM_COMPLETION_BUDGET_DB: db, LLM_COMPLETION_DAILY_LIMIT: '4' };
  const now = Date.parse('2026-12-31T00:00:00Z');
  const concurrent = await Promise.all(
    Array.from({ length: 16 }, () => reserveCompletion(env, now)),
  );
  assert.equal(concurrent.filter(Boolean).length, 4);
  assert.equal(
    (
      await db
        .prepare('SELECT calls FROM search_completion_budget WHERE day=?')
        .bind('2026-12-31')
        .first()
    ).calls,
    4,
  );
  assert.equal(await reserveCompletion(env, now + 86400000), true);
  console.log('Local D1 completion budget: 4/16 reservations, UTC rollover OK (synthetic)');
} finally {
  if (proxy) await proxy.dispose();
  await rm(persist, { recursive: true, force: true });
}
