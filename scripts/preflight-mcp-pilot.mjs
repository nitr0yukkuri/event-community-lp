// Explicit operator-only remote preflight. SELECT schema metadata and bounded
// aggregate counts, never event payloads, private source records or credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMcpPilotConfig } from './create-mcp-pilot-config.mjs';

const configPath = 'workers/mcp/wrangler.pilot.generated.toml';
export const schemaSql =
  "SELECT name, sql FROM sqlite_schema WHERE type='view' AND name IN ('public_events','community_events') ORDER BY name";
export const occurrenceSchemaSql =
  "SELECT name, sql FROM sqlite_schema WHERE type='trigger' AND name IN ('community_occurrence_grant_guard','community_occurrence_immutable_update','community_occurrence_immutable_delete') ORDER BY name";
export const migrationsSql = 'SELECT name FROM d1_migrations ORDER BY name';
export const countsSql =
  'SELECT (SELECT count(*) FROM (SELECT 1 FROM events LIMIT 1001)) AS events, (SELECT count(*) FROM (SELECT 1 FROM community_events LIMIT 1001)) AS visible_events, (SELECT count(*) FROM (SELECT 1 FROM community_shared_urls LIMIT 10001)) AS shared_urls';

const normalize = (sql) => sql.trim().replace(/;$/, '').replace(/\s+/g, ' ');
const view = (source, name) => {
  const sql = source.match(new RegExp('CREATE VIEW ' + name + ' AS[\\s\\S]*?;'))?.[0];
  if (!sql) throw Error('Missing reviewed view: ' + name);
  return normalize(sql);
};
const occurrenceTriggers = [
  'community_occurrence_grant_guard',
  'community_occurrence_immutable_update',
  'community_occurrence_immutable_delete',
];
const trigger = (source, name) => {
  // Trigger bodies contain semicolons, including CASE expressions. Match
  // through the final END immediately before the next schema statement.
  const sql = source.match(
    new RegExp('CREATE TRIGGER ' + name + '\\b[\\s\\S]*?END;(?=\\s*(?:CREATE|DROP|$))'),
  )?.[0];
  if (!sql) throw Error('Missing reviewed trigger: ' + name);
  return normalize(sql);
};
export function verifyPilotSchema({ migrations, views, occurrenceSchema }, expected) {
  assert.deepEqual(
    migrations.map((row) => row.name),
    expected.migrations,
  );
  assert.equal(views.length, 2);
  for (const name of ['public_events', 'community_events']) {
    const actual = views.find((row) => row.name === name)?.sql;
    if (typeof actual !== 'string' || normalize(actual) !== expected.views[name])
      throw Error('Production view differs from reviewed schema: ' + name);
  }
  assert.equal(occurrenceSchema.length, occurrenceTriggers.length);
  for (const name of occurrenceTriggers) {
    const actual = occurrenceSchema.find((row) => row.name === name)?.sql;
    if (typeof actual !== 'string' || normalize(actual) !== expected.occurrenceTriggers[name])
      throw Error('Production trigger differs from reviewed schema: ' + name);
  }
}
export async function reviewedSchema() {
  const occurrence = await readFile('migrations/0020_community_occurrence_grants.sql', 'utf8');
  return {
    migrations: (await readdir('migrations')).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort(),
    views: {
      public_events: view(await readFile('migrations/0007_freshness.sql', 'utf8'), 'public_events'),
      community_events: view(occurrence, 'community_events'),
    },
    occurrenceTriggers: Object.fromEntries(
      occurrenceTriggers.map((name) => [name, trigger(occurrence, name)]),
    ),
  };
}
function readRemote(sql) {
  let result;
  try {
    result = JSON.parse(
      execFileSync(
        process.execPath,
        [
          resolve('node_modules/wrangler/bin/wrangler.js'),
          'd1',
          'execute',
          'EVENTS_DB',
          '--remote',
          '--config',
          resolve(configPath),
          '--json',
          '--command',
          sql,
        ],
        {
          encoding: 'utf8',
          timeout: 30_000,
          maxBuffer: 100_000,
          env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ),
    );
  } catch {
    throw Error('Remote read-only D1 preflight failed; check the authorized account and D1 access');
  }
  if (
    !Array.isArray(result) ||
    result.length !== 1 ||
    result[0].success !== true ||
    !Array.isArray(result[0].results)
  )
    throw Error('Unexpected D1 read response');
  return result[0].results;
}
async function main() {
  // Check the operator explicitly selected remote read and the generated file is
  // the disabled production-pilot profile, byte-for-byte. Never accept an override.
  if (process.argv.length !== 3 || process.argv[2] !== '--remote')
    throw Error('Explicit --remote required after account quota/permissions review');
  const root = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  const template = await readFile('workers/mcp/wrangler.pilot.example.toml', 'utf8');
  const disabled = renderMcpPilotConfig(template, root);
  if ((await readFile(configPath, 'utf8')) !== disabled)
    throw Error('Generate the disabled production pilot config first');
  const expected = await reviewedSchema();
  verifyPilotSchema(
    {
      migrations: readRemote(migrationsSql),
      views: readRemote(schemaSql),
      occurrenceSchema: readRemote(occurrenceSchemaSql),
    },
    expected,
  );
  const counts = readRemote(countsSql);
  if (
    counts.length !== 1 ||
    !['events', 'visible_events', 'shared_urls'].every(
      (k) => Number.isSafeInteger(counts[0][k]) && counts[0][k] >= 0,
    )
  )
    throw Error('Unexpected aggregate count');
  if (counts[0].events > 1000 || counts[0].shared_urls > 10000)
    throw Error('Catalog exceeds the pilot sizing envelope; measure row reads before activation');
  console.log(
    JSON.stringify({
      schema: 'matches-reviewed-migrations',
      migrations: expected.migrations.length,
      ...counts[0],
      note: 'Counts only; not proof of consent, quota, website readiness or permission to activate.',
    }),
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
