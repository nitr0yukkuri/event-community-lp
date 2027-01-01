// Explicit operator-only remote preflight. SELECT schema metadata and bounded
// aggregate counts, never event payloads, private source records or credentials.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMcpPilotConfig } from './create-mcp-pilot-config.mjs';

const configPath = 'workers/mcp/wrangler.pilot.generated.toml';
export const schemaSql =
  "SELECT name, sql FROM sqlite_schema WHERE type='view' AND name IN ('public_events','community_events','independent_official_valid_proofs','occurrence_valid_grants') ORDER BY name";
export const occurrenceSchemaSql =
  "SELECT name, sql FROM sqlite_schema WHERE type='trigger' AND name IN ('community_occurrence_grant_guard','community_occurrence_immutable_update','community_occurrence_immutable_delete','independent_policy_immutable_update','independent_policy_immutable_delete','independent_policy_revoke_immutable_update','independent_policy_revoke_immutable_delete','independent_proof_guard','independent_proof_immutable_update','independent_proof_immutable_delete','independent_proof_revoke_guard') ORDER BY name";
export const independentTablesSql =
  "SELECT name, sql FROM sqlite_schema WHERE type='table' AND name IN ('community_occurrence_actions','independent_source_policies','independent_source_policy_revocations','independent_official_attestations') ORDER BY name";
export const migrationsSql = 'SELECT name FROM d1_migrations ORDER BY name';
// Ignore only SQLite/internal D1 objects, not arbitrary extra application objects.
// Explicit schema definitions cover constraints whose SQLite autoindexes have NULL SQL.
export const appSchemaSql =
  "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND NOT (type='table' AND name=tbl_name AND name IN ('d1_migrations','_cf_KV','sqlite_sequence','sqlite_stat1','sqlite_stat4')) ORDER BY type,name";
export const knownLegacyMigration = '0019_community_direct_join.sql';
export const countsSql =
  'SELECT (SELECT count(*) FROM (SELECT 1 FROM events LIMIT 1001)) AS events, (SELECT count(*) FROM (SELECT 1 FROM community_events LIMIT 1001)) AS visible_events, (SELECT count(*) FROM (SELECT 1 FROM community_shared_urls LIMIT 10001)) AS shared_urls';

const normalize = (sql) => sql.trim().replace(/;$/, '').replace(/\s+/g, ' ');
function compareSchema(rows, expected, kind) {
  assert.equal(rows.length, Object.keys(expected).length);
  for (const name of Object.keys(expected)) {
    const actual = rows.find((x) => x.name === name)?.sql;
    if (typeof actual !== 'string' || normalize(actual) !== expected[name])
      throw Error('Production ' + kind + ' differs from reviewed schema: ' + name);
  }
}
function verifyMigrationLedger(rows, expected) {
  const actual = rows.map((row) => row.name);
  const allowedLegacy = [...expected, knownLegacyMigration].sort();
  if (actual.length === expected.length && actual.every((name, i) => name === expected[i]))
    return 'canonical';
  // The named extra is accepted only after the reviewed corrective view and
  // both publication-basis migrations are present, never instead of 0019.
  if (
    expected.includes('0019_community_role_hints.sql') &&
    expected.includes('0020_community_occurrence_grants.sql') &&
    expected.includes('0021_independent_official_publication.sql') &&
    !expected.includes(knownLegacyMigration) &&
    actual.length === allowedLegacy.length &&
    actual.every((name, i) => name === allowedLegacy[i])
  )
    return 'reconciled-known-legacy';
  throw Error('Production migration ledger differs from reviewed history');
}

// Do not collapse whitespace in quoted SQL literals or comments. Exact stored
// SQL (apart from edge whitespace and trailing semicolon) is conservative.
function appSchemaDefinition(row) {
  return [row.type, row.name, row.tbl_name, row.sql.trim().replace(/;$/, '')];
}
function verifyAppSchema(rows, expected) {
  if (!Array.isArray(rows) || rows.length !== expected.length)
    throw Error('Production application schema object count differs from reviewed schema');
  for (let i = 0; i < rows.length; i++) {
    const actual = rows[i];
    if (
      typeof actual?.sql !== 'string' ||
      !appSchemaDefinition(actual).every((value, j) => value === expected[i][j])
    )
      throw Error('Production application schema differs from reviewed schema: ' + expected[i][1]);
  }
}
export function verifyPilotSchema(
  { migrations, views, occurrenceSchema, independentTables, appSchema },
  expected,
) {
  const ledger = verifyMigrationLedger(migrations, expected.migrations);
  compareSchema(views, expected.views, 'view');
  compareSchema(occurrenceSchema, expected.occurrenceTriggers, 'trigger');
  compareSchema(independentTables, expected.independentTables, 'table');
  verifyAppSchema(appSchema, expected.appSchema);
  return ledger;
}
export async function reviewedSchema() {
  // Apply checked-in, reviewed SQL only to a new ephemeral in-memory SQLite.
  // Never execute a migration against the remote target of this tool.
  const migrations = (await readdir('migrations'))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  const local = new DatabaseSync(':memory:');
  try {
    for (const m of migrations) local.exec(await readFile('migrations/' + m, 'utf8'));
    const get = (sql, count) => {
      const rows = local.prepare(sql).all();
      assert.equal(rows.length, count, 'Reviewed schema objects missing');
      return Object.fromEntries(rows.map((x) => [x.name, normalize(x.sql)]));
    };
    return {
      migrations,
      views: get(schemaSql, 4),
      occurrenceTriggers: get(occurrenceSchemaSql, 11),
      independentTables: get(independentTablesSql, 4),
      appSchema: local.prepare(appSchemaSql).all().map(appSchemaDefinition),
    };
  } finally {
    local.close();
  }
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
  const ledger = verifyPilotSchema(
    {
      migrations: readRemote(migrationsSql),
      views: readRemote(schemaSql),
      occurrenceSchema: readRemote(occurrenceSchemaSql),
      independentTables: readRemote(independentTablesSql),
      appSchema: readRemote(appSchemaSql),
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
      ledger,
      schemaObjects: expected.appSchema.length,
      ...counts[0],
      note: 'Counts only; not proof of consent, quota, website readiness or permission to activate.',
    }),
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
