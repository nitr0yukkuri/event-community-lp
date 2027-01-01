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
    };
    assert.doesNotThrow(() => verifyPilotSchema(actual, expected));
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
