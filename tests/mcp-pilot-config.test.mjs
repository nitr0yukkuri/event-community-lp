import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { renderMcpPilotConfig } from '../scripts/create-mcp-pilot-config.mjs';
import { pilotActive, PILOT_DAILY_LIMIT } from '../shared/mcp/pilot.mjs';
import { effectiveBudgetLimit } from '../shared/mcp/budget.mjs';
const template = await readFile('workers/mcp/wrangler.pilot.example.toml', 'utf8');
const root = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const now = Date.parse('2027-01-01T00:00:00Z');
const expires = '2027-01-02T00:00:00Z';
const origin = 'https://event-community-mcp-pilot.account-test.workers.dev';
const activation = { enabled: true, confirmed: true, origin, expires };

test('MCP pilot configuration defaults off, targets exact reviewed D1, never modifies root config', () => {
  const copy = JSON.stringify(root);
  const config = renderMcpPilotConfig(template, root);
  for (const name of [
    'MCP_ENABLED',
    'MCP_RELEASE_APPROVED',
    'CATALOG_ENABLED',
    'PUBLIC_INDEXABLE',
    'MCP_SKILLS_ENABLED',
    'MCP_SKILLS_LICENSE_APPROVED',
  ])
    assert.match(config, new RegExp('^' + name + ' = "false"$', 'm'));
  assert.match(config, /^workers_dev = false$/m);
  assert.match(config, /^MCP_DAILY_TOOL_LIMIT = "0"$/m);
  assert.ok(config.includes(root.d1_databases[0].database_id));
  assert.equal(JSON.stringify(root), copy);
  assert.doesNotMatch(config, /^MCP_PILOT_TOKEN\s*=/m);
});
test('activation is exact origin, confirmed, short lived, scoped to MCP and capped', () => {
  const config = renderMcpPilotConfig(template, root, activation, now);
  assert.match(config, /^workers_dev = true$/m);
  assert.match(config, /^MCP_ACCESS_MODE = "private_bearer"$/m);
  assert.match(config, /^PUBLIC_INDEXABLE = "false"$/m);
  assert.match(config, /^MCP_DAILY_TOOL_LIMIT = "20"$/m);
  assert.match(config, /^MCP_RELEASE_APPROVED = "true"$/m);
  assert.ok(config.includes(expires));
  assert.doesNotMatch(config, /^MCP_PILOT_TOKEN\s*=/m);
  for (const option of [
    { confirmed: false },
    { expires: '2026-12-31T23:59:59Z' },
    { expires: '2027-01-11T00:00:00Z' },
    { expires: '2027-02-30T00:00:00Z' },
    { origin: origin + '/mcp' },
    { origin: 'https://event-community-mcp-staging.acc.workers.dev' },
    { origin: 'https://event-community-mcp-pilot.example.workers.dev.evil.net' },
  ])
    assert.throws(() => renderMcpPilotConfig(template, root, { ...activation, ...option }, now));
  assert.throws(() =>
    renderMcpPilotConfig(
      template,
      {
        d1_databases: [
          { ...root.d1_databases[0], database_name: 'event-community-catalog-staging' },
        ],
      },
      activation,
      now,
    ),
  );
});
test('pilot runtime enforces credential format, expiry, Skills-off and daily limit', () => {
  const env = {
    MCP_ACCESS_MODE: 'private_bearer',
    MCP_PILOT_TOKEN: 'a'.repeat(43),
    MCP_PILOT_EXPIRES_AT: expires,
    MCP_DAILY_TOOL_LIMIT: '20',
  };
  assert.equal(pilotActive(env, now), true);
  assert.equal(pilotActive(env, Date.parse(expires)), false);
  assert.equal(pilotActive({ ...env, MCP_PILOT_TOKEN: '' }, now), false);
  assert.equal(pilotActive({ ...env, MCP_SKILLS_ENABLED: 'true' }, now), false);
  assert.equal(effectiveBudgetLimit(env), PILOT_DAILY_LIMIT);
  assert.equal(effectiveBudgetLimit({ ...env, MCP_DAILY_TOOL_LIMIT: '21' }), 0);
  assert.equal(effectiveBudgetLimit({ ...env, MCP_DAILY_TOOL_LIMIT: '0' }), 0);
  assert.equal(
    effectiveBudgetLimit({ MCP_ACCESS_MODE: 'anonymous', MCP_DAILY_TOOL_LIMIT: '50' }),
    50,
  );
});

test('read-only preflight verifies exact view and occurrence trigger definitions and all migration names', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const {
    schemaSql,
    occurrenceSchemaSql,
    independentTablesSql,
    appSchemaSql,
    verifyPilotSchema,
    reviewedSchema,
    countsSql,
  } = await import('../scripts/preflight-mcp-pilot.mjs');
  const expected = await reviewedSchema();
  const db = new DatabaseSync(':memory:');
  try {
    for (const migration of expected.migrations)
      db.exec(await readFile('migrations/' + migration, 'utf8'));
    const actual = {
      migrations: expected.migrations.map((name) => ({ name })),
      views: db.prepare(schemaSql).all(),
      occurrenceSchema: db.prepare(occurrenceSchemaSql).all(),
      independentTables: db.prepare(independentTablesSql).all(),
      appSchema: db.prepare(appSchemaSql).all(),
    };
    assert.equal(verifyPilotSchema(actual, expected), 'canonical');
    assert.deepEqual(
      { ...db.prepare(countsSql).get() },
      { events: 0, visible_events: 0, shared_urls: 0 },
    );
    assert.throws(() =>
      verifyPilotSchema({ ...actual, migrations: actual.migrations.slice(0, -1) }, expected),
    );
    assert.throws(
      () =>
        verifyPilotSchema(
          {
            ...actual,
            views: actual.views.map((x) =>
              x.name === 'community_events'
                ? { ...x, sql: 'CREATE VIEW community_events AS SELECT * FROM public_events' }
                : x,
            ),
          },
          expected,
        ),
      /reviewed schema/,
    );
    assert.throws(() =>
      verifyPilotSchema(
        {
          ...actual,
          independentTables: actual.independentTables.filter(
            (t) => t.name !== 'independent_official_attestations',
          ),
        },
        expected,
      ),
    );
    assert.throws(
      () =>
        verifyPilotSchema(
          {
            ...actual,
            independentTables: actual.independentTables.map((t) =>
              t.name === 'independent_source_policies'
                ? { ...t, sql: 'CREATE TABLE independent_source_policies(id TEXT)' }
                : t,
            ),
          },
          expected,
        ),
      /Production table differs/,
    );
    // A correct migration ledger and public view cannot attest to missing or
    // replaced DB guards, so the very same metadata query must detect both.
    db.exec('DROP TRIGGER community_occurrence_grant_guard');
    assert.throws(() =>
      verifyPilotSchema(
        { ...actual, occurrenceSchema: db.prepare(occurrenceSchemaSql).all() },
        expected,
      ),
    );
    db.exec(
      'CREATE TRIGGER community_occurrence_grant_guard BEFORE INSERT ON community_occurrence_actions BEGIN SELECT 1; END',
    );
    assert.throws(
      () =>
        verifyPilotSchema(
          { ...actual, occurrenceSchema: db.prepare(occurrenceSchemaSql).all() },
          expected,
        ),
      /Production trigger differs.*community_occurrence_grant_guard/,
    );
    for (const name of [
      'community_occurrence_immutable_update',
      'community_occurrence_immutable_delete',
      'independent_proof_guard',
      'independent_policy_revoke_immutable_delete',
    ]) {
      assert.throws(
        () =>
          verifyPilotSchema(
            {
              ...actual,
              occurrenceSchema: actual.occurrenceSchema.map((x) =>
                x.name === name
                  ? {
                      ...x,
                      sql:
                        'CREATE TRIGGER ' +
                        name +
                        ' BEFORE UPDATE ON community_occurrence_actions BEGIN SELECT 1; END',
                    }
                  : x,
              ),
            },
            expected,
          ),
        /Production trigger differs/,
      );
    }
  } finally {
    db.close();
  }
});

// Model the observed production-only view; this is deliberately not a new
// migration file or a claim that the historical script was recovered.
const observedDirectJoin = `DROP VIEW community_events;
CREATE VIEW community_events AS
SELECT e.slug,r.payload,r.category,r.start_at,r.deadline_at,r.support_status,
 e.published_at,e.published_version,e.first_published_at
FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version
JOIN publication_evidence p ON p.event_id=e.id AND p.version=e.published_version
JOIN community_shared_urls s ON s.canonical_url=substr(r.identity_key,1,length(r.identity_key)-length(r.start_at)-1)
 AND r.identity_key=s.canonical_url||char(10)||r.start_at
WHERE e.published_version IS NOT NULL AND json_extract(r.payload,'$.listing_permission')='yes'
 AND json_extract(r.payload,'$.technical_relevance')='yes';`;

test('known legacy ledger is accepted only after forward convergence of the full reviewed schema', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const {
    schemaSql,
    occurrenceSchemaSql,
    independentTablesSql,
    appSchemaSql,
    migrationsSql,
    knownLegacyMigration,
    verifyPilotSchema,
    reviewedSchema,
    countsSql,
  } = await import('../scripts/preflight-mcp-pilot.mjs');
  const expected = await reviewedSchema();
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)');
    const record = db.prepare('INSERT INTO d1_migrations(name) VALUES(?)');
    const apply = async (name) => {
      db.exec(await readFile('migrations/' + name, 'utf8'));
      record.run(name);
    };
    const actual = () => ({
      migrations: db.prepare(migrationsSql).all(),
      views: db.prepare(schemaSql).all(),
      occurrenceSchema: db.prepare(occurrenceSchemaSql).all(),
      independentTables: db.prepare(independentTablesSql).all(),
      appSchema: db.prepare(appSchemaSql).all(),
    });
    const firstNew = expected.migrations.indexOf('0019_community_role_hints.sql');
    assert.ok(firstNew > 0);
    for (const migration of expected.migrations.slice(0, firstNew)) await apply(migration);
    db.exec(observedDirectJoin);
    record.run(knownLegacyMigration);
    db.prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)').run(
      'https://example.test/event/1',
      '2026-12-31T00:00:00.000Z',
    );
    assert.throws(() => verifyPilotSchema(actual(), expected));
    for (const migration of expected.migrations.slice(firstNew)) await apply(migration);
    const converged = actual();
    assert.equal(verifyPilotSchema(converged, expected), 'reconciled-known-legacy');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(
      { ...db.prepare(countsSql).get() },
      { events: 0, visible_events: 0, shared_urls: 1 },
    );
    const wrongLedgers = [
      converged.migrations.filter((x) => x.name !== '0019_community_role_hints.sql'),
      [...converged.migrations, { name: '9999_unknown.sql' }],
      [...converged.migrations, { name: knownLegacyMigration }],
      converged.migrations.map((x) =>
        x.name === knownLegacyMigration ? { name: '0019_alternate.sql' } : x,
      ),
    ];
    for (const migrations of wrongLedgers)
      assert.throws(
        () => verifyPilotSchema({ ...converged, migrations }, expected),
        /migration ledger/,
      );
    assert.throws(
      () => verifyPilotSchema({ ...converged, appSchema: undefined }, expected),
      /schema object count/,
    );
    // The older narrow checks would have missed each of these app objects.
    for (const name of [
      'community_role_hints',
      'community_role_hints_expiry',
      'community_role_hints_drop_after_review',
    ]) {
      assert.throws(
        () =>
          verifyPilotSchema(
            {
              ...converged,
              appSchema: converged.appSchema.filter((row) => row.name !== name),
            },
            expected,
          ),
        /schema object count/,
      );
      assert.throws(
        () =>
          verifyPilotSchema(
            {
              ...converged,
              appSchema: converged.appSchema.map((row) =>
                row.name === name ? { ...row, sql: row.sql + ' -- changed' } : row,
              ),
            },
            expected,
          ),
        /application schema differs/,
      );
    }
    // SQLite permits a trigger with the same name as a bookkeeping table.
    // Never ignore such a user-created object merely because its name matches.
    db.exec('CREATE TABLE _cf_KV(key TEXT PRIMARY KEY,value TEXT)');
    for (const name of ['d1_migrations', '_cf_KV']) {
      db.exec(
        'CREATE TRIGGER ' + name + ' AFTER INSERT ON community_shared_urls BEGIN SELECT 1; END',
      );
      assert.throws(() => verifyPilotSchema(actual(), expected), /schema object count/);
      db.exec('DROP TRIGGER ' + name);
    }
    assert.equal(verifyPilotSchema(actual(), expected), 'reconciled-known-legacy');
    db.exec('CREATE TABLE rogue_table(value TEXT)');
    assert.throws(() => verifyPilotSchema(actual(), expected), /schema object count/);
    db.exec(
      'DROP TABLE rogue_table; DROP INDEX community_role_hints_expiry; CREATE INDEX community_role_hints_expiry ON community_role_hints(observed_at)',
    );
    assert.throws(() => verifyPilotSchema(actual(), expected), /application schema differs/);
    // Even an exact ledger and unchanged focused rows cannot attest to a
    // different SQL literal anywhere in the full app schema.
    const literalDrift = converged.appSchema.map((row) =>
      row.name === 'community_role_hints'
        ? { ...row, sql: row.sql.replace('category:conference', 'category: conference') }
        : row,
    );
    assert.throws(
      () => verifyPilotSchema({ ...converged, appSchema: literalDrift }, expected),
      /application schema differs/,
    );
  } finally {
    db.close();
  }
});
