import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { catalog } from '../shared/catalog/repository.mjs';
import { EDITORIAL_NOTE } from '../shared/catalog/editorial-attribution.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { handleEditor } from '../workers/editor/index.mjs';
import { handleSite } from '../workers/site/index.mjs';
import { handleMcp } from '../shared/mcp/server.mjs';
import { catalogAction } from '../workers/publisher/member-catalog.mjs';
import { checkSources, checkScholarshipSources } from '../workers/publisher/maintenance.mjs';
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
  proxy = await getPlatformProxy({ configPath, persist: { path: join(persist, 'v3') } });
  const db = proxy.env.EVENTS_DB,
    c = catalog(db);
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
  let seq = 0;
  const ctx = () => ({
    actorId: env.EDITOR_ACTOR_ID,
    operationId: 'fixture-' + ++seq,
    capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
  });
  const url = 'https://events.example.net/repeated';
  const add = async (name, start) => {
    const v = await c.add(
      {
        url,
        start,
        name,
        description: 'Synthetic verified event details',
        category: 'conference',
        tags: ['go', 'typescript'],
        format: 'online',
        address_country: 'JP',
        source_checked_at: '2025-01-01T00:00:00Z',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        public_access: 'yes',
        support: 'no',
        registration: 'unknown',
      },
      ctx(),
    );
    const p = await c.preview(v.slug);
    await c.confirmReview(
      v.slug,
      1,
      p.event,
      ctx(),
      Object.fromEntries(
        evidenceKeys(p.event).map((k) => [
          k,
          { url: p.event.url, checked_at: p.event.source_checked_at },
        ]),
      ),
    );
    await c.action('approve', v.slug, 1, ctx());
    return v;
  };
  const a = await add('UniqueOccurrenceA', '2090-01-01T10:00+09:00'),
    b = await add('UniqueOccurrenceB', '2090-02-01T10:00+09:00');
  await db
    .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
    .bind(url, new Date().toISOString())
    .run();
  const editor = async (command) => {
    const r = await handleEditor(
      new Request(env.EDITOR_ORIGIN + '/editor', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + env.EDITOR_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(command),
      }),
      env,
    );
    return { status: r.status, data: await r.json() };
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
  const assertRoutes = async (visible) => {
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
      const t = await r.text();
      const token = path === '/sitemap.xml' ? a.slug : 'UniqueOccurrenceA';
      assert.equal(t.includes(token), visible, path);
      assert.ok(!t.includes(path === '/sitemap.xml' ? b.slug : 'UniqueOccurrenceB'), path);
    }
    assert.equal((await get('/api/events/' + a.slug)).status, visible ? 200 : 404);
    assert.equal((await get('/events/' + a.slug + '/')).status, visible ? 200 : 404);
    assert.equal((await search()).includes('UniqueOccurrenceA'), visible, 'MCP');
    const projectResponse = await search({ projectTags: ['go', 'typescript'] });
    const rpc = projectResponse.startsWith('event:')
      ? projectResponse
          .split(/\r?\n/)
          .find((line) => line.startsWith('data:'))
          ?.slice(5)
      : projectResponse;
    assert.ok(rpc);
    const project = JSON.parse(rpc).result.structuredContent;
    assert.equal(
      project.events.some((e) => e.slug === a.slug),
      visible,
      'MCP project fit',
    );
    assert.ok(!project.events.some((e) => e.slug === b.slug));
    if (visible)
      assert.deepEqual(project.events.find((e) => e.slug === a.slug).project_fit.matched_tags, [
        'go',
        'typescript',
      ]);
    assert.equal((await discord()).includes('UniqueOccurrenceA'), visible, 'Discord');
  };
  await assertRoutes(false);
  const st = (await editor({ action: 'occurrenceStatus', slug: a.slug })).data.result;
  const grant = {
    action: 'grantOccurrence',
    slug: a.slug,
    version: 1,
    publishedAt: st.published_at,
    priorSequence: 0,
    operationId: 'grant-fixture',
  };
  const parallel = await Promise.all([
    editor(grant),
    editor({ ...grant, operationId: 'grant-racer' }),
  ]);
  assert.deepEqual(parallel.map((x) => x.status).sort(), [200, 400]);
  const accepted = parallel[0].status === 200 ? grant : { ...grant, operationId: 'grant-racer' };
  await assertRoutes(true);
  assert.equal(
    (await editor({ action: 'revokeOccurrence', slug: a.slug, operationId: 'revoke-fixture' }))
      .status,
    200,
  );
  await assertRoutes(false);
  assert.equal((await editor(accepted)).status, 200);
  await assertRoutes(false);
  console.log(
    'Local D1 new occurrence view, grant/revoke, Site + MCP SDK handler + Discord member catalog: pass',
  );

  // Independent source fixture: no Discord ledger, role hints, or API fetch involved.
  const independentUrl = 'https://organizer.example.net/public-event';
  const independent = {
    action: 'addIndependentOfficial',
    policyId: 'test-policy',
    event: {
      url: independentUrl,
      name: 'UniqueIndependentFixture',
      description: 'Synthetic independent official event',
      start: '2090-03-01T10:00+09:00',
      category: 'conference',
      format: 'online',
      address_country: 'JP',
      listing_permission: 'yes',
      technical_relevance: 'yes',
      source_checked_at: '2025-01-01T00:00:00Z',
      public_access: 'yes',
      support: 'no',
      registration: 'unknown',
    },
    attest: {
      independentlyDiscovered: true,
      officialFactsOnly: true,
      termsReviewed: true,
      noPersonalData: true,
    },
    operationId: 'independent-create',
  };
  assert.equal((await editor(independent)).status, 400);
  await db
    .prepare('INSERT INTO independent_source_policies VALUES(?,?,?,?,?,?)')
    .bind(
      'test-policy',
      'https://organizer.example.net',
      'https://organizer.example.net/terms',
      '2024-01-01T00:00:00.000Z',
      '2099-01-01T00:00:00.000Z',
      'manual-official-page',
    )
    .run();
  assert.equal(
    (
      await editor({
        ...independent,
        event: {
          ...independent.event,
          description: 'Synthetic demo@example.net <@123456789012345678>',
        },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await editor({
        ...independent,
        event: { ...independent.event, description: '50% off; contact alice%40example.net' },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await editor({
        ...independent,
        event: {
          ...independent.event,
          url: 'https://organizer.example.net/public-event?ref=abc%40example.net&discount=50%',
        },
      })
    ).status,
    400,
  );
  const created = await editor(independent);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const { slug, proofId } = created.data.result;
  const preview = await c.preview(slug);
  await c.confirmReview(
    slug,
    1,
    preview.event,
    ctx(),
    Object.fromEntries(
      evidenceKeys(preview.event).map((k) => [
        k,
        { url: independentUrl, checked_at: preview.event.source_checked_at },
      ]),
    ),
  );
  await c.action('approve', slug, 1, ctx());
  const assertIndependent = async (visible) => {
    for (const path of [
      '/events/',
      '/api/events',
      '/api/events?window=1',
      '/events.xml',
      '/events.ics',
      '/sitemap.xml',
    ]) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      const body = await response.text();
      assert.equal(
        body.includes(path === '/sitemap.xml' ? slug : 'UniqueIndependentFixture'),
        visible,
        path,
      );
      assert.ok(!body.includes(proofId), path);
    }
    assert.equal((await get('/api/events/' + slug)).status, visible ? 200 : 404);
    assert.equal((await get('/events/' + slug + '/')).status, visible ? 200 : 404);
    const mcpText = await search();
    const discordText = await discord();
    assert.equal(mcpText.includes('UniqueIndependentFixture'), visible, 'MCP');
    assert.equal(discordText.includes('UniqueIndependentFixture'), visible, 'Discord');
    if (visible) {
      const api = await (await get('/api/events/' + slug)).json();
      assert.equal(api.editorial_note, EDITORIAL_NOTE);
      assert.equal(api.url, independentUrl);
      const html = await (await get('/events/' + slug + '/')).text();
      assert.ok(html.includes(EDITORIAL_NOTE));
      assert.ok(html.includes('出典：<a href="' + independentUrl));
      for (const path of ['/events.xml', '/events.ics']) {
        const text = (await (await get(path)).text()).replace(/\r\n /g, '');
        assert.ok(text.includes(EDITORIAL_NOTE), path);
        assert.ok(text.includes('出典: ' + independentUrl), path);
      }
      assert.ok(mcpText.includes(EDITORIAL_NOTE));
      assert.ok(mcpText.includes(independentUrl));
      assert.ok(discordText.includes(EDITORIAL_NOTE));
      assert.ok(discordText.includes(independentUrl));
    }
  };
  await assertIndependent(false);
  const state = (await editor({ action: 'occurrenceStatus', slug })).data.result;
  const publish = {
    action: 'grantIndependentOfficial',
    slug,
    version: 1,
    proofId,
    publishedAt: state.published_at,
    priorSequence: 0,
    operationId: 'independent-publish',
  };
  const competing = await Promise.all([
    editor(publish),
    editor({ ...publish, operationId: 'independent-racer' }),
  ]);
  assert.deepEqual(competing.map((x) => x.status).sort(), [200, 400]);
  await assertIndependent(true);
  // Simulate an old prepared independent record from before the detector fix.
  // Even an exact approval and proof cannot publish an encoded private contact.
  const historicalUrl =
    'https://organizer.example.net/private-fixture?ref=abc%40example.net&discount=50%';
  const historicalCtx = ctx();
  const historical = await c.add(
    {
      ...independent.event,
      url: historicalUrl,
      start: '2090-05-01T10:00+09:00',
      name: 'SyntheticPrivateEncodedFixture',
      description: '50% off; contact alice%40example.net',
    },
    historicalCtx,
  );
  const historicalId = (
    await db.prepare('SELECT id FROM events WHERE slug=?').bind(historical.slug).first()
  ).id;
  await db
    .prepare('INSERT INTO independent_official_attestations VALUES(?,?,?,?,?,?,?,1)')
    .bind(
      'before-fix-proof',
      historicalId,
      1,
      'test-policy',
      historicalUrl,
      historicalCtx.operationId,
      '2025-01-01T00:00:00.000Z',
    )
    .run();
  const hp = await c.preview(historical.slug);
  await c.confirmReview(
    historical.slug,
    1,
    hp.event,
    ctx(),
    Object.fromEntries(
      evidenceKeys(hp.event).map((k) => [
        k,
        { url: historicalUrl, checked_at: hp.event.source_checked_at },
      ]),
    ),
  );
  await c.action('approve', historical.slug, 1, ctx());
  const hs = (await editor({ action: 'occurrenceStatus', slug: historical.slug })).data.result;
  assert.equal(hs.valid_independent_proof_id, 'before-fix-proof');
  assert.equal(
    (
      await editor({
        action: 'grantIndependentOfficial',
        slug: historical.slug,
        version: 1,
        proofId: 'before-fix-proof',
        publishedAt: hs.published_at,
        priorSequence: 0,
        operationId: 'encoded-private-grant',
      })
    ).status,
    400,
  );
  for (const path of [
    '/events/',
    '/api/events',
    '/api/events?window=1',
    '/events.xml',
    '/events.ics',
    '/sitemap.xml',
  ]) {
    const body = await (await get(path)).text();
    assert.ok(
      !body.includes('SyntheticPrivateEncodedFixture') &&
        !body.includes(historical.slug) &&
        !body.includes('abc%40example.net'),
      path,
    );
  }
  assert.equal((await get('/api/events/' + historical.slug)).status, 404);
  assert.equal((await get('/events/' + historical.slug + '/')).status, 404);
  assert.ok(!(await search()).includes('SyntheticPrivateEncodedFixture'));
  assert.ok(!(await discord()).includes('SyntheticPrivateEncodedFixture'));

  const maintenanceEnv = {
    ...env,
    SOURCE_FETCH_ENABLED: 'true',
    SOURCE_CRON_ENABLED: 'true',
    SCHOLARSHIP_CHECK_ENABLED: 'true',
    SOURCE_RULES: JSON.stringify([{ origin: 'https://organizer.example.net', pathPrefix: '/' }]),
  };
  let calls = 0;
  const mockUpstream = async () => {
    calls++;
    throw Error('No external network permitted');
  };
  await checkSources(maintenanceEnv, mockUpstream);
  await checkScholarshipSources(maintenanceEnv, mockUpstream);
  assert.equal(calls, 0, 'manual-only independent event cannot trigger HTTP');
  assert.equal(
    (
      await editor({
        action: 'revokeIndependentPolicy',
        policyId: 'test-policy',
        operationId: 'policy-revoke',
      })
    ).status,
    200,
  );
  await assertIndependent(false);
  assert.equal(
    (
      await editor(
        competing[0].status === 200 ? publish : { ...publish, operationId: 'independent-racer' },
      )
    ).status,
    200,
  );
  await assertIndependent(false);
  await checkSources(maintenanceEnv, mockUpstream);
  await checkScholarshipSources(maintenanceEnv, mockUpstream);
  assert.equal(calls, 0, 'revoked independent event cannot trigger HTTP');
  console.log(
    'Independent official publication and policy revocation across real D1/Site/SDK MCP/Discord: pass',
  );
} finally {
  if (proxy) await proxy.dispose();
  await rm(persist, { recursive: true, force: true });
}
