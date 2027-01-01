import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { handleEditor } from '../workers/editor/index.mjs';
import { handleSite } from '../workers/site/index.mjs';
import { handleMcp } from '../shared/mcp/server.mjs';
import { catalogAction } from '../workers/publisher/member-catalog.mjs';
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
  const search = async () => {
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
          params: { name: 'search_events', arguments: {} },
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
    for (const path of ['/events/', '/api/events', '/events.xml', '/events.ics', '/sitemap.xml']) {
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
} finally {
  if (proxy) await proxy.dispose();
  await rm(persist, { recursive: true, force: true });
}
