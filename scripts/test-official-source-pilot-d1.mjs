import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import {
  assertCanonicalTarget,
  createLocalPilot,
  officialFacts,
  TARGET,
} from './official-source-pilot.mjs';
import { EDITORIAL_NOTE } from '../shared/catalog/editorial-attribution.mjs';
import { handleSite } from '../workers/site/index.mjs';
import { handleMcp } from '../shared/mcp/server.mjs';
import { catalogAction } from '../workers/publisher/member-catalog.mjs';
import {
  appSchemaSql,
  schemaSql,
  occurrenceSchemaSql,
  independentTablesSql,
  migrationsSql,
  reviewedSchema,
  verifyPilotSchema,
} from './preflight-mcp-pilot.mjs';
const persist = await mkdtemp(join(tmpdir(), 'occurrence-d1-'));
const configPath = resolve('workers/discovery/wrangler.example.toml');
let proxy;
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
    { stdio: 'inherit', env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } },
  );
  proxy = await getPlatformProxy({
    remoteBindings: false,
    envFiles: [],
    configPath,
    persist: { path: join(persist, 'v3') },
  });
  const db = proxy.env.EVENTS_DB;
  const read = async (sql) => (await db.prepare(sql).all()).results;
  assert.equal(
    verifyPilotSchema(
      {
        migrations: await read(migrationsSql),
        views: await read(schemaSql),
        occurrenceSchema: await read(occurrenceSchemaSql),
        independentTables: await read(independentTablesSql),
        appSchema: await read(appSchemaSql),
      },
      await reviewedSchema(),
    ),
    'canonical',
  );
  console.log('Real local D1 metadata matches the full reviewed schema');
  const limit = { limit: async () => ({ success: true }) };
  const env = {
    EVENTS_DB: db,
    CATALOG_ENABLED: 'true',
    PUBLIC_SITE_URL: 'https://community.example.net/',
    PUBLIC_INDEXABLE: 'true',
    PUBLIC_DISCORD_INVITE_CODE: 'test-code',
    EDITOR_ENABLED: 'true',
    EDITOR_ORIGIN: 'https://editor.example.net',
    EDITOR_ACTOR_ID: 'fixture-admin',
    EDITOR_TOKEN: 'x'.repeat(43),
    EDITOR_RATE_LIMIT: limit,
    MCP_ENABLED: 'true',
    MCP_ACCESS_MODE: 'anonymous',
    MCP_RELEASE_APPROVED: 'true',
    MCP_PUBLIC_ORIGIN: 'https://mcp.example.net',
    MCP_RATE_LIMIT: limit,
    MCP_CLIENT_LIMIT: limit,
    MCP_BUDGET: {
      idFromName: () => 1,
      get: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
    },
    MCP_DAILY_TOOL_LIMIT: '100',
  };
  const get = (path) => handleSite(new Request(env.PUBLIC_SITE_URL.slice(0, -1) + path), env);
  const search = async (args = {}) => {
    const r = await handleMcp(
      new Request(env.MCP_PUBLIC_ORIGIN + '/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'search_events', arguments: args },
        }),
      }),
      env,
    );
    assert.equal(r.status, 200);
    return await r.text();
  };
  const discord = async () =>
    JSON.stringify(
      await catalogAction(
        { type: 2, data: { name: 'events' }, member: { roles: [] } },
        env,
      )((url) => handleSite(new Request(url), env)),
    );

  assertCanonicalTarget(TARGET);
  assert.throws(() => assertCanonicalTarget({ ...TARGET, databaseId: 'wrong' }));
  const checkedAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const invalid = { db, localDatabaseId: TARGET.databaseId, checkedAt, authorizedReview: true };
  await assert.rejects(createLocalPilot(invalid), /local-only/);
  await assert.rejects(
    createLocalPilot({
      ...invalid,
      localDatabaseId: '00000000-0000-0000-0000-000000000000',
      authorizedReview: false,
    }),
    /local-only/,
  );
  const { run } = await createLocalPilot({
    db,
    localDatabaseId: '00000000-0000-0000-0000-000000000000',
    checkedAt,
    authorizedReview: true,
  });
  const name = officialFacts(checkedAt).event.name;
  const url = officialFacts(checkedAt).event.url;
  await assert.rejects(
    run({ phase: 'prepare', consent: 'grant', operationId: 'wrong-consent' }),
    /confirmation/,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM independent_source_policies').first()).n,
    0,
  );
  const { slug, proofId } = await run({
    phase: 'prepare',
    consent: 'prepare',
    operationId: 'pilot-prepare',
  });
  await assert.rejects(
    run({ phase: 'prepare', consent: 'prepare', operationId: 'duplicate' }),
    /empty catalog/,
  );
  const check = async (visible) => {
    for (const path of [
      '/events/',
      '/api/events',
      '/api/events?window=1',
      '/events.xml',
      '/events.ics',
      '/sitemap.xml',
    ]) {
      const r = await get(path);
      assert.equal(r.status, 200, path);
      const text = (await r.text()).replace(/\r\n /g, '');
      assert.equal(
        text.includes(path === '/sitemap.xml' ? slug : name),
        path === '/sitemap.xml' ? false : visible,
        path,
      );
      assert.ok(!text.includes(proofId));
    }
    assert.equal((await get('/api/events/' + slug)).status, visible ? 200 : 404);
    assert.equal((await get('/events/' + slug + '/')).status, visible ? 200 : 404);
    assert.equal((await search()).includes(name), visible);
    assert.equal((await discord()).includes(name), visible);
  };
  const phase = (phase, other = {}) =>
    run({ phase, consent: phase, slug, proofId, operationId: 'pilot-' + phase, ...other });
  await check(false);
  const preview = await phase('preview', { operationId: undefined });
  assert.equal(preview.event.url, url);
  await assert.rejects(phase('grant'), /undefined|null|expected/i);
  await assert.rejects(phase('confirm', { proofId: 'wrong' }), /Wrong proof/);
  await assert.rejects(phase('approve'), /refused/);
  await phase('confirm');
  await phase('approve');
  await check(false);
  await phase('grant');
  await check(true);
  const api = await (await get('/api/events/' + slug)).json();
  assert.equal(api.url, url);
  assert.equal(api.editorial_note, EDITORIAL_NOTE);
  for (const field of ['description', 'deadline']) assert.equal(api[field], null);
  for (const field of ['registration_state', 'support_state']) assert.equal(api[field], 'unknown');
  await assert.rejects(phase('grant'), /first explicit grant/);
  await phase('revoke');
  await check(false);
  console.log(
    'PASS: authorized fixture phases, exact target and proof, 9 public surfaces, noindex sitemap, revoke',
  );
} finally {
  if (proxy) await proxy.dispose();
  await rm(persist, { recursive: true, force: true });
}
