import { grantFixture } from '../tests/fixtures/occurrence-grant.mjs';
// Real local D1 binding via Wrangler/workerd, no production access or Discord.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { discovery } from '../shared/discovery/candidates.mjs';
import { processOne } from '../shared/discovery/extract.mjs';
import { handleCommunityShare } from '../workers/community-ingress/index.mjs';
import { feed } from '../shared/site/catalog-feeds.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { catalog } from '../shared/catalog/repository.mjs';
import { handleEditor } from '../workers/editor/index.mjs';
import { handleMcp, executeTool } from '../shared/mcp/server.mjs';
import { execute as executePublisher } from '../workers/publisher/index.mjs';
import { listPage, detailPage, listApi, sitemapResponse } from '../shared/site/catalog-web.mjs';
const persist = await mkdtemp(join(tmpdir(), 'event-catalog-d1-'));
const configPath = resolve('workers/discovery/wrangler.example.toml');
let proxy, server;
async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}
async function stopServer() {
  if (!server || server.exitCode !== null) return;
  try {
    if (process.platform === 'win32') server.kill();
    else process.kill(-server.pid, 'SIGTERM');
  } catch {}
  for (let i = 0; i < 30 && server.exitCode === null; i++) await sleep(100);
  if (server.exitCode === null) {
    try {
      if (process.platform === 'win32') server.kill('SIGKILL');
      else process.kill(-server.pid, 'SIGKILL');
    } catch {}
  }
}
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
  const db = proxy.env.EVENTS_DB;
  // A deferred advisory read is not a reservation. The original atomic
  // admission still governs the concurrent requests across a UTC boundary.
  let providerNow = Date.parse('2027-01-01T23:50:00Z');
  const provider = discovery(db, { enabled: true, clock: () => providerNow });
  const providerQuota = { intervalMs: 30 * 60000, dailyLimit: 1 };
  assert.deepEqual(await provider.providerRequestDue('connpass-fixture', providerQuota), {
    due: true,
  });
  assert.equal(
    (await provider.reserveProviderRequest('connpass-fixture', providerQuota)).reserved,
    true,
  );
  assert.deepEqual(await provider.providerRequestDue('connpass-fixture', providerQuota), {
    due: false,
    reason: 'daily_limit',
  });
  providerNow += 20 * 60000;
  assert.deepEqual(await provider.providerRequestDue('connpass-fixture', providerQuota), {
    due: false,
    reason: 'interval',
  });
  providerNow += 10 * 60000;
  assert.deepEqual(await provider.providerRequestDue('connpass-fixture', providerQuota), {
    due: true,
  });
  const reservations = await Promise.all([
    provider.reserveProviderRequest('connpass-fixture', providerQuota),
    provider.reserveProviderRequest('connpass-fixture', providerQuota),
  ]);
  assert.equal(reservations.filter((r) => r.reserved).length, 1);
  assert.equal(
    (
      await db
        .prepare('SELECT requests FROM discovery_provider_limits WHERE provider=?')
        .bind('connpass-fixture')
        .first()
    ).requests,
    1,
  );

  const policy = JSON.stringify([
    { origin: 'https://events.example.net', pathPrefix: '/conference' },
  ]);
  // Real workerd/D1 verifies the atomic host admission SQL, independently
  // of the in-memory SQLite regression tests. All URLs are synthetic.
  let leaseClock = Date.now();
  const leaseUrl = 'https://leases.example.net/conference';
  const leaseOrigin = new URL(leaseUrl).origin;
  const leaseService = discovery(db, {
    enabled: true,
    policy: JSON.stringify([{ origin: leaseOrigin, pathPrefix: '/conference' }]),
    clock: () => leaseClock,
  });
  const leaseCandidate = await leaseService.enqueue(leaseUrl);
  const expiredJob = await leaseService.claim();
  leaseClock += 120001;
  const liveJob = await leaseService.claim();
  assert.equal(liveJob.id, expiredJob.id);
  assert.notEqual(liveJob.lease_id, expiredJob.lease_id);
  assert.equal(await leaseService.reserveHost(expiredJob), false);
  assert.equal(
    await db
      .prepare('SELECT requests FROM discovery_host_limits WHERE origin=?')
      .bind(leaseOrigin)
      .first(),
    null,
  );
  assert.equal(await leaseService.reserveHost(liveJob), true);
  assert.equal(
    (
      await db
        .prepare('SELECT requests FROM discovery_host_limits WHERE origin=?')
        .bind(leaseOrigin)
        .first()
    ).requests,
    1,
  );
  assert.equal(await leaseService.fail(liveJob, 'not_found'), true);
  await db.prepare('DELETE FROM discovery_candidates WHERE id=?').bind(leaseCandidate.id).run();
  await db.prepare('DELETE FROM discovery_host_limits WHERE origin=?').bind(leaseOrigin).run();
  console.log('Local D1 expired discovery claim cannot reserve host quota.');
  const service = discovery(db, { enabled: true, policy });
  const url = 'https://events.example.net/conference';
  // Exercise the actual authenticated receiver against local D1. The request is
  // synthetic: no Discord, official website, or production service is contacted.
  const shareEnv = {
    EVENTS_DB: db,
    SHARE_ENABLED: 'true',
    ACK_OPERATOR_ONLY_SHARING: 'true',
    SHARE_ORIGIN: 'https://share.example.net',
    SHARE_GUILD_ID: '123456789012345678',
    SHARE_CHANNEL_IDS: '123456789012345679',
    SHARE_TOKEN: 'x'.repeat(43),
    SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
    SOURCE_RULES: policy,
  };
  const payload = {
    guild_id: shareEnv.SHARE_GUILD_ID,
    channel_id: shareEnv.SHARE_CHANNEL_IDS,
    url,
  };
  const post = (data = payload, auth = shareEnv.SHARE_TOKEN, settings = shareEnv) =>
    handleCommunityShare(
      new Request(shareEnv.SHARE_ORIGIN + '/share', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      settings,
    );
  assert.equal((await post(payload, 'y'.repeat(43))).status, 401);
  assert.equal((await post({ ...payload, channel_id: '123456789012345680' })).status, 403);
  assert.equal((await post({ ...payload, message: 'not retained' })).status, 403);
  assert.equal(
    (
      await post(payload, shareEnv.SHARE_TOKEN, {
        ...shareEnv,
        SHARE_RATE_LIMIT: { limit: async () => ({ success: false }) },
      })
    ).status,
    429,
  );
  assert.equal(
    (
      await post(payload, shareEnv.SHARE_TOKEN, {
        ...shareEnv,
        SHARE_RATE_LIMIT: {
          limit: async () => {
            throw Error('unavailable');
          },
        },
      })
    ).status,
    503,
  );
  assert.equal(
    (await post(payload, shareEnv.SHARE_TOKEN, { ...shareEnv, SHARE_ENABLED: 'false' })).status,
    404,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM community_shared_urls').bind().first()).n,
    0,
  );
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM discovery_candidates').bind().first()).n,
    0,
  );
  // Real local D1: receipt failure rolls the candidate back (not an orphan),
  // and two concurrent requests at the shared cap cannot create two candidates.
  const atomA = url + '/atomic-a',
    atomB = url + '/atomic-b';
  await db
    .prepare(
      "CREATE TRIGGER fixture_fail_share BEFORE INSERT ON community_shared_urls WHEN NEW.canonical_url='https://events.example.net/conference/atomic-a' BEGIN SELECT RAISE(ABORT,'synthetic receipt failure'); END",
    )
    .run();
  assert.equal((await post({ ...payload, url: atomA })).status, 503);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM discovery_candidates').first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM community_shared_urls').first()).n, 0);
  await db.prepare('DROP TRIGGER fixture_fail_share').run();
  await db
    .prepare(
      "WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<9999) INSERT INTO community_shared_urls SELECT 'https://seed.example.net/event/'||n,? FROM nums",
    )
    .bind(new Date().toISOString())
    .run();
  const race = await Promise.all([
    post({ ...payload, url: atomA }),
    post({ ...payload, url: atomB }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 503]);
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM community_shared_urls').first()).n,
    10000,
  );
  assert.equal((await db.prepare('SELECT count(*) AS n FROM discovery_candidates').first()).n, 1);
  assert.equal(
    (
      await db
        .prepare(
          'SELECT count(*) AS n FROM discovery_candidates c WHERE NOT EXISTS(SELECT 1 FROM community_shared_urls s WHERE s.canonical_url=c.canonical_url)',
        )
        .first()
    ).n,
    0,
  );
  assert.equal((await db.prepare('SELECT count(*) AS n FROM community_events').first()).n, 0);
  await db.batch([
    db.prepare('DELETE FROM discovery_candidates WHERE canonical_url IN (?,?)').bind(atomA, atomB),
    db
      .prepare(
        'DELETE FROM community_shared_urls WHERE canonical_url IN (?,?) OR canonical_url LIKE ?',
      )
      .bind(atomA, atomB, 'https://seed.example.net/event/%'),
  ]);
  const same = await Promise.all([post(), post({ ...payload, url: url + '?utm_source=test' })]);
  assert.deepEqual(
    same.map((r) => r.status),
    [200, 200],
  );
  const receipts = await Promise.all(same.map((r) => r.json()));
  assert.equal(receipts.filter((r) => r.accepted && !r.duplicate).length, 1);
  assert.equal(receipts.filter((r) => r.accepted && r.duplicate).length, 1);
  console.log('Local D1 generic share receipt/candidate race, rollback and replay verified.');
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM community_shared_urls').bind().first()).n,
    1,
  );
  const shareRow = await db.prepare('SELECT * FROM community_shared_urls').bind().first();
  assert.deepEqual(Object.keys(shareRow).sort(), ['canonical_url', 'first_shared_at']);
  assert.equal(shareRow.canonical_url, url);
  assert.equal(
    (await db.prepare('SELECT count(*) AS n FROM discovery_candidates').bind().first()).n,
    1,
  );
  const a = await service.enqueue(url),
    b = await service.enqueue(url + '?utm_source=test');
  assert.equal(a.id, b.id);
  const outcome = await processOne(service, {
    policy,
    request: async () =>
      new Response(
        '{"@type":"Event","name":"Go Conference","startDate":"2090-01-20T10:00+09:00"}',
        { headers: { 'Content-Type': 'application/json' } },
      ),
  });
  assert.equal(outcome.status, 'review');
  const [review] = await service.review();
  const event = {
    name: 'Go Conference',
    url,
    start: '2090-01-20T10:00+09:00',
    end: '2090-01-20T18:00+09:00',
    category: 'conference',
    format: 'online',
    address_country: 'JP',
    description: 'Synthetic integration fixture',
    tags: ['go'],
    public_access: 'yes',
    listing_permission: 'yes',
    technical_relevance: 'yes',
    source_checked_at: '2025-01-01T10:00+09:00',
  };
  const actorId = '123456789012345678';
  let i = 0;
  const context = () => ({
    actorId,
    capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
    operationId: String(223456789012345678n + BigInt(++i)),
  });
  const promoted = await service.promote(a.id, review.version, event, context());
  const markShared = async (url) =>
    db
      .prepare('INSERT OR IGNORE INTO community_shared_urls VALUES(?,?)')
      .bind(url, new Date().toISOString())
      .run();
  const c = catalog(db),
    env = {
      EVENTS_DB: db,
      CATALOG_ENABLED: 'true',
      PUBLIC_SITE_URL: 'https://community.example.net/',
      PUBLIC_INDEXABLE: 'true',
      PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
    };
  const limiter = { limit: async () => ({ success: true }) };
  const publisherUrl = url + '/publisher-approval';
  await markShared(publisherUrl);
  const publisherDraft = await c.add(
    {
      ...event,
      name: 'Publisher approval integration',
      url: publisherUrl,
      source_checked_at:
        new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16) + '+09:00',
    },
    context(),
  );
  const publisherReview = context();
  const publisherSnapshot = (await c.preview(publisherDraft.slug)).event;
  const publisherEvidence = Object.fromEntries(
    evidenceKeys(publisherSnapshot).map((key) => [
      key,
      { url: publisherSnapshot.url, checked_at: publisherSnapshot.source_checked_at },
    ]),
  );
  await c.confirmReview(
    publisherDraft.slug,
    publisherDraft.version,
    publisherSnapshot,
    publisherReview,
    publisherEvidence,
  );
  const publisherCommand = {
    name: 'approve',
    opts: { id: publisherDraft.slug, version: publisherDraft.version },
  };
  const publisherInteraction = () => {
    const operation = context().operationId;
    return { id: operation, member: { user: { id: actorId } } };
  };
  await assert.rejects(
    executePublisher(publisherCommand, publisherInteraction(), db, env, fetch, []),
    /操作権限がありません/,
  );
  assert.equal(await c.get(publisherDraft.slug), null);
  const publisherReply = await executePublisher(
    publisherCommand,
    publisherInteraction(),
    db,
    env,
    fetch,
    ['catalog:approve'],
  );
  assert.match(publisherReply, /公式情報の版を承認しました/);
  assert.ok(await c.get(publisherDraft.slug));
  await c.action('unpublish', publisherDraft.slug, publisherDraft.version, context());
  assert.equal(await c.get(publisherDraft.slug), null);
  const mcpEnv = {
    ...env,
    MCP_ENABLED: 'true',
    MCP_ACCESS_MODE: 'anonymous',
    MCP_DAILY_TOOL_LIMIT: '100',
    MCP_BUDGET: {
      idFromName: () => 1,
      get: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
    },
    MCP_RELEASE_APPROVED: 'true',
    MCP_PUBLIC_ORIGIN: 'https://mcp.example.net',
    MCP_RATE_LIMIT: limiter,
    MCP_CLIENT_LIMIT: limiter,
  };
  async function mcpSearch() {
    const r = await handleMcp(
      new Request('https://mcp.example.net/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'search_events', arguments: { tag: 'go' } },
        }),
      }),
      mcpEnv,
    );
    assert.equal(r.status, 200);
    const raw = await r.text();
    const value = r.headers.get('Content-Type')?.includes('text/event-stream')
      ? JSON.parse(
          raw
            .split(/\r?\n/)
            .find((x) => x.startsWith('data:'))
            .slice(5),
        )
      : JSON.parse(raw);
    return value.result.structuredContent.events;
  }
  assert.equal((await mcpSearch()).length, 0);
  const req = (path) => new Request('https://community.example.net' + path),
    path = '/events/' + promoted.slug + '/';
  async function checkFeeds(present) {
    for (const type of ['rss', 'ics']) {
      const response = await feed(req('/events.' + (type === 'rss' ? 'xml' : 'ics')), env, type);
      assert.equal(response.status, 200, type);
      const body = await response.text();
      if (present) assert.match(body, /Go Conference/);
      else assert.doesNotMatch(body, /Go Conference/);
    }
  }
  assert.equal((await detailPage(req(path), env, promoted.slug)).status, 404);
  assert.equal((await (await listApi(req('/api/events?tag=go'), env)).json()).events.length, 0);
  await checkFeeds(false);
  const reviewCtx = context(),
    snapshot = (await c.preview(promoted.slug)).event;
  await c.confirmReview(
    promoted.slug,
    1,
    snapshot,
    reviewCtx,
    Object.fromEntries(
      evidenceKeys(snapshot).map((k) => [
        k,
        { url: snapshot.url, checked_at: snapshot.source_checked_at },
      ]),
    ),
  );
  await c.action('approve', promoted.slug, 1, reviewCtx);
  await grantFixture(db, promoted.slug, context());
  assert.equal((await detailPage(req(path), env, promoted.slug)).status, 200);
  assert.equal(
    (await (await listApi(req('/api/events?tag=go'), env)).json()).events[0].slug,
    promoted.slug,
  );
  await checkFeeds(true);
  assert.equal((await mcpSearch())[0].slug, promoted.slug);
  assert.match(await (await listPage(req('/events/?tag=go'), env)).text(), /Go Conference/);
  assert.ok(
    (
      await (await sitemapResponse(req('/sitemap.xml'), env, () => Response.error())).text()
    ).includes(path),
  );
  await c.action('unpublish', promoted.slug, 1, context());
  assert.equal((await detailPage(req(path), env, promoted.slug)).status, 404);
  assert.equal((await (await listApi(req('/api/events?tag=go'), env)).json()).events.length, 0);
  await checkFeeds(false);
  assert.ok(
    !(
      await (await sitemapResponse(req('/sitemap.xml'), env, () => Response.error())).text()
    ).includes(path),
  );
  assert.equal((await mcpSearch()).length, 0);
  // Exercise program-level lodging filters using the actual local D1 binding.
  const stayUrl = url + '/lodging',
    supportUrl = url + '/support',
    programUrl = url + '/support/stay';
  const stayEvent = {
    ...event,
    url: stayUrl,
    name: 'Lodging integration',
    support: 'yes',
    support_url: supportUrl,
    scholarship_programs: [
      {
        id: 'stay',
        name: 'Stay',
        url: programUrl,
        travel_support: 'yes',
        lodging_support: 'yes',
        deadline: '2089-12-20T23:59+09:00',
      },
    ],
  };
  await markShared(stayUrl);
  const stay = await c.add(stayEvent, context());
  assert.equal((await c.list({ lodgingSupport: true })).length, 0);
  const stayCtx = context(),
    staySnapshot = (await c.preview(stay.slug)).event;
  const staySources = Object.fromEntries(
    evidenceKeys(staySnapshot).map((k) => [
      k,
      {
        url: k.startsWith('scholarship_programs.')
          ? programUrl
          : k.startsWith('support')
            ? supportUrl
            : stayUrl,
        checked_at: staySnapshot.source_checked_at,
      },
    ]),
  );
  await c.confirmReview(stay.slug, 1, staySnapshot, stayCtx, staySources);
  await c.action('approve', stay.slug, 1, stayCtx);
  await grantFixture(db, stay.slug, context());
  const stayResult = await executeTool(
    'search_scholarships',
    { lodgingSupport: true, travelSupport: true, support: 'deadline_future' },
    db,
    'https://community.example.net',
  );
  assert.deepEqual(
    stayResult.structuredContent.events.map((x) => x.slug),
    [stay.slug],
  );
  assert.deepEqual(stayResult.structuredContent.events[0].matching_scholarship_ids, ['stay']);
  await c.action('unpublish', stay.slug, 1, context());
  assert.equal((await c.list({ lodgingSupport: true })).length, 0);
  console.log(
    'Local workerd D1 migrations, candidate promotion, approval, public search, SDK MCP and unpublish passed.',
  );
  // Exercise the deployed Site Worker route path, not only direct handler calls, on the same
  // disposable state. No remote binding or account credentials are used.
  const publishFixture = async (input) => {
    await markShared(input.url);
    const created = await c.add(input, context());
    const reviewContext = context();
    const snapshot = (await c.preview(created.slug)).event;
    const evidence = Object.fromEntries(
      evidenceKeys(snapshot).map((key) => [
        key,
        { url: snapshot.url, checked_at: snapshot.source_checked_at },
      ]),
    );
    await c.confirmReview(created.slug, 1, snapshot, reviewContext, evidence);
    await c.action('approve', created.slug, 1, reviewContext);
    await grantFixture(db, created.slug, context());
    return created;
  };
  // Exercise the supplied OSC Osaka Connpass URL in disposable local D1 only.
  // The share IDs and review approval below are synthetic; no Discord, Connpass,
  // or Cloudflare service is contacted by this test.
  const ospnUrl = 'https://ospn.connpass.com/event/412239/';
  const ospnPolicy = JSON.stringify([
    { origin: 'https://ospn.connpass.com', pathPrefix: '/event' },
  ]);
  const ospnShare = await post({ ...payload, url: ospnUrl }, shareEnv.SHARE_TOKEN, {
    ...shareEnv,
    SOURCE_RULES: ospnPolicy,
  });
  assert.equal(ospnShare.status, 200);
  assert.deepEqual(await ospnShare.json(), { accepted: true, duplicate: false });
  const ospnShareRow = await db
    .prepare('SELECT canonical_url FROM community_shared_urls WHERE canonical_url=?')
    .bind(ospnUrl)
    .first();
  assert.equal(ospnShareRow?.canonical_url, ospnUrl);

  const ospnDraft = JSON.parse(
    await readFile(resolve('editorial/drafts/osc-osaka-2027.json'), 'utf8'),
  ).event;
  const ospnEvent = {
    ...ospnDraft,
    url: ospnUrl,
    listing_permission: 'yes',
    public_access: 'yes',
    technical_relevance: 'yes',
    source_checked_at:
      new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16) + '+09:00',
  };
  // These permission fields and the approval are test-only attestations. The
  // event stays in the temporary local D1 and the directory is removed in finally.
  const ospnSearch = () =>
    executeTool('search_events', { tag: 'oss' }, db, 'https://community.example.net/');
  assert.equal((await ospnSearch()).structuredContent.events.length, 0);
  const ospnCreated = await c.add(ospnEvent, context());
  assert.equal((await ospnSearch()).structuredContent.events.length, 0);
  const ospnSnapshot = (await c.preview(ospnCreated.slug)).event;
  const ospnReview = context();
  const ospnEvidenceUrl = 'https://event.ospn.jp/osc2027-osaka/';
  const ospnEvidence = Object.fromEntries(
    evidenceKeys(ospnSnapshot).map((key) => [
      key,
      { url: ospnEvidenceUrl, checked_at: ospnSnapshot.source_checked_at },
    ]),
  );
  await c.confirmReview(
    ospnCreated.slug,
    ospnCreated.version,
    ospnSnapshot,
    ospnReview,
    ospnEvidence,
  );
  await c.action('approve', ospnCreated.slug, ospnCreated.version, ospnReview);
  await grantFixture(db, ospnCreated.slug, context());
  const ospnHit = await ospnSearch();
  assert.equal(ospnHit.structuredContent.events.length, 1);
  assert.equal(ospnHit.structuredContent.events[0].official_url, ospnUrl);
  const ospnDetails = await executeTool(
    'get_event_details',
    { slug: ospnCreated.slug },
    db,
    'https://community.example.net/',
  );
  assert.equal(ospnDetails.structuredContent.event.name, 'オープンソースカンファレンス2027 Osaka');
  await c.action('unpublish', ospnCreated.slug, ospnCreated.version, context());
  assert.equal((await ospnSearch()).structuredContent.events.length, 0);
  console.log(
    'OSC Osaka 2027 Connpass URL: local share, review gate, MCP search/details and unpublish passed.',
  );

  const visible = await publishFixture({
    ...event,
    name: 'Visible integration event',
    url: url + '/visible',
  });
  const visibleSoon = await publishFixture({
    ...event,
    name: 'Sooner integration event',
    url: url + '/visible-sooner',
    start: '2090-01-10T10:00+09:00',
    end: '2090-01-10T18:00+09:00',
  });
  const visibleMiddle = await publishFixture({
    ...event,
    name: 'Middle integration event',
    url: url + '/visible-middle',
    start: '2090-01-30T10:00+09:00',
    end: '2090-01-30T18:00+09:00',
  });
  const visibleLater = await publishFixture({
    ...event,
    name: 'Later integration event',
    url: url + '/visible-later',
    tags: ['go', 'typescript'],
    start: '2090-02-10T10:00+09:00',
    end: '2090-02-10T18:00+09:00',
  });
  const mcpEvents = await executeTool('search_events', {}, db, 'https://community.example.net/');
  assert.deepEqual(
    mcpEvents.structuredContent.events.map((x) => x.slug),
    [visibleSoon.slug, visible.slug, visibleMiddle.slug, visibleLater.slug],
  );
  assert.equal(mcpEvents.structuredContent.events[0].official_url, url + '/visible-sooner');
  const editorToken = 'test_'.padEnd(43, 'a'),
    editorEnv = {
      EVENTS_DB: db,
      EDITOR_ENABLED: 'true',
      EDITOR_ORIGIN: 'https://editor.example.net',
      EDITOR_ACTOR_ID: 'local-operator',
      EDITOR_TOKEN: editorToken,
      EDITOR_RATE_LIMIT: limiter,
      EDITOR_DISCOVERY_ENABLED: 'true',
      SOURCE_RULES: policy,
    };
  const editorCall = async (body) => {
    const res = await handleEditor(
      new Request('https://editor.example.net/editor', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + editorToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      editorEnv,
    );
    assert.equal(res.status, 200);
    return (await res.json()).result;
  };
  const draft = await editorCall({
    action: 'add',
    operationId: 'editor-add',
    event: { ...event, url: url + '/editor-test', name: 'Editor integration' },
  });
  const ep = await editorCall({ action: 'preview', slug: draft.slug });
  assert.equal(await c.get(draft.slug), null);
  await editorCall({
    action: 'confirm',
    operationId: 'editor-confirm',
    slug: draft.slug,
    version: 1,
    event: ep.event,
    sources: Object.fromEntries(
      evidenceKeys(ep.event).map((k) => [
        k,
        { url: ep.event.url, checked_at: ep.event.source_checked_at },
      ]),
    ),
  });
  await editorCall({
    action: 'approve',
    operationId: 'editor-approve',
    slug: draft.slug,
    version: 1,
  });
  assert.equal((await c.get(draft.slug)).name, 'Editor integration');
  await editorCall({ action: 'unpublish', operationId: 'editor-stop', slug: draft.slug });
  assert.equal(await c.get(draft.slug), null);
  const identities = await editorCall({
    action: 'identityMatches',
    url: ep.event.url + '?utm_source=fixture',
    start: ep.event.start,
  });
  assert.deepEqual(identities, {
    requested_start_at: ep.event.start_at,
    truncated: false,
    matches: [
      {
        slug: draft.slug,
        state: 'UNPUBLISHED',
        match: 'same_start',
        reserved_start_at: ep.event.start_at,
        head_version: 1,
        head_start_at: ep.event.start_at,
        published_version: null,
        published_start_at: null,
      },
    ],
  });
  assert.equal(await c.get(draft.slug), null);
  console.log(
    'Private Editor identity lookup with real local D1 preserves an unpublished reservation.',
  );
  const manualUrl = url + '/manual-recovery';
  const manualCandidate = await service.enqueue(manualUrl);
  let manualJob;
  for (;;) {
    const job = await service.claim();
    if (!job) break;
    if (job.id === manualCandidate.id) {
      manualJob = job;
      break;
    }
    assert.equal(await service.fail(job, 'unsupported'), true);
  }
  assert.ok(manualJob);
  assert.equal(await service.fail(manualJob, 'unsupported'), true);
  const failed = await editorCall({ action: 'failedCandidates', limit: 20, offset: 0 });
  const failedCandidate = failed.find((candidate) => candidate.id === manualCandidate.id);
  assert.ok(failedCandidate);
  const manualDraft = await editorCall({
    action: 'promoteManual',
    operationId: 'editor-manual-promote',
    id: manualCandidate.id,
    version: failedCandidate.version,
    event: {
      ...event,
      url: manualUrl,
      source_checked_at: '2026-12-13T10:00+09:00',
      public_access: 'unknown',
      technical_relevance: 'unknown',
      listing_permission: 'unknown',
    },
  });
  assert.equal((await c.preview(manualDraft.slug)).state, 'REVIEW');
  assert.equal(await c.get(manualDraft.slug), null);
  assert.equal(
    (
      await db
        .prepare(
          'SELECT method FROM revision_evidence WHERE event_id=(SELECT id FROM events WHERE slug=?)',
        )
        .bind(manualDraft.slug)
        .first()
    ).method,
    'manual-editor',
  );
  console.log('Private editor with real local D1: draft, exact review, approval and stop passed.');
  await proxy.dispose();
  proxy = undefined;
  const port = await freePort(),
    origin = 'http://127.0.0.1:' + port,
    canonicalSite = 'https://community.example.net';
  let logs = '',
    spawnError;
  server = spawn(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--local',
      '--config',
      resolve('workers/site/wrangler.example.jsonc'),
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      persist,
      '--var',
      'CATALOG_ENABLED:true',
      // Wrangler rewrites the URL visible to the local Worker to the configured
      // synthetic canonical origin. HTTP requests still go only to loopback;
      // no production host, DNS lookup or guard exception is involved.
      '--local-upstream',
      new URL(canonicalSite).hostname,
      '--upstream-protocol',
      'https',
      '--var',
      'NATURAL_SEARCH_ENABLED:true',
      '--var',
      'PUBLIC_SITE_URL:' + canonicalSite + '/',
      '--var',
      'PUBLIC_INDEXABLE:false',
      '--var',
      'PUBLIC_DISCORD_INVITE_CODE:test-invite',
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  server.on('error', (e) => {
    spawnError = e;
  });
  for (const pipe of [server.stdout, server.stderr])
    pipe.on('data', (chunk) => {
      logs = (logs + chunk.toString()).slice(-12000);
    });
  try {
    let response;
    for (let i = 0; i < 120; i++) {
      if (spawnError || server.exitCode !== null) throw Error('Site Worker dev exited');
      try {
        response = await fetch(origin + '/api/events/summary', {
          signal: AbortSignal.timeout(1000),
        });
        break;
      } catch {
        await sleep(250);
      }
    }
    assert.ok(response, 'Site Worker did not become ready');
    assert.equal(response.status, 200);
    const summary = await response.json();
    assert.equal(summary.counts.total, 4);
    assert.deepEqual(
      summary.latest.map((x) => x.slug),
      [visibleSoon.slug, visible.slug, visibleMiddle.slug],
    );
    const home = await fetch(origin + '/');
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.match(homeHtml, /id="latest-events"/);
    assert.match(homeHtml, /id="latest-status"/);
    assert.match(homeHtml, /Discordに参加する/);
    const preview = await fetch(origin + '/events/ai/', {
      method: 'POST',
      headers: { Origin: canonicalSite, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query: 'Goのカンファレンス' }),
    });
    assert.equal(preview.status, 200);
    assert.match(await preview.text(), /country=JP/);
    const list = await fetch(origin + '/conferences/?tag=go');
    assert.equal(list.status, 200);
    assert.match(await list.text(), /Visible integration event/);
    assert.equal((await fetch(origin + '/events/' + visible.slug + '/')).status, 200);
    assert.equal((await fetch(origin + path)).status, 404);
    assert.equal((await fetch(origin + '/api/events/' + promoted.slug)).status, 404);
    assert.match(await (await fetch(origin + '/events.ics')).text(), /Visible integration event/);
    assert.ok(!(await (await fetch(origin + '/sitemap.xml')).text()).includes('<loc>'));
    console.log('Local Site Worker assets, D1 routes, catalog, feeds and preview noindex passed.');
  } catch (e) {
    console.error(logs);
    throw e;
  }

  await stopServer();
  server = undefined;
  const mcpPort = await freePort(),
    mcpOrigin = 'http://127.0.0.1:' + mcpPort;
  logs = '';
  spawnError = undefined;
  server = spawn(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      String(mcpPort),
      '--persist-to',
      persist,
      '--config',
      resolve('tests/fixtures/mcp-local.toml'),
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  server.on('error', (e) => {
    spawnError = e;
  });
  for (const pipe of [server.stdout, server.stderr])
    pipe.on('data', (chunk) => {
      logs = (logs + chunk.toString()).slice(-12000);
    });
  try {
    let response;
    for (let i = 0; i < 120; i++) {
      if (spawnError || server.exitCode !== null) throw Error('MCP worker exited');
      try {
        response = await fetch(mcpOrigin + '/health', { signal: AbortSignal.timeout(1000) });
        break;
      } catch {
        await sleep(250);
      }
    }
    assert.equal(response?.status, 404);
    async function rpc(method, params = {}) {
      const r = await fetch(mcpOrigin + '/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const raw = await r.text();
      assert.equal(r.status, 200, raw);
      return r.headers.get('Content-Type')?.includes('text/event-stream')
        ? JSON.parse(
            raw
              .split(/\r?\n/)
              .find((x) => x.startsWith('data:'))
              .slice(5),
          )
        : JSON.parse(raw);
    }
    const hello = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'local-worker-test', version: '1' },
    });
    assert.equal(hello.result.protocolVersion, '2025-11-25');
    const list = await rpc('tools/list');
    assert.equal(list.result.tools.length, 3);
    const skills = await rpc('skills/list');
    assert.equal(skills.result.skills.length, 4);
    const read = await rpc('resources/read', { uri: 'skill://find-tech-events/SKILL.md' });
    assert.match(read.result.contents[0].text, /name: find-tech-events/);
    const search = () => rpc('tools/call', { name: 'search_events', arguments: { tag: 'go' } });
    for (let i = 0; i < 2; i++) {
      const hit = await search();
      assert.deepEqual(
        hit.result.structuredContent.events.map((x) => x.slug),
        [visibleSoon.slug, visible.slug, visibleMiddle.slug, visibleLater.slug],
      );
      assert.equal(hit.result.structuredContent.events[0].official_url, url + '/visible-sooner');
    }
    const exhausted = await search();
    assert.equal(exhausted.result.isError, true);
    assert.match(exhausted.result.structuredContent.error, /budget exhausted/);
    console.log(
      'Local MCP Worker HTTP, real D1, bundled Skills and global Durable Object admission passed.',
    );
  } catch (e) {
    console.error(logs);
    throw e;
  }

  // A separate local worker/DO budget with the exact same synthetic D1 fixture.
  // No actual staging deployment, account token or real data is used.
  await stopServer();
  server = undefined;
  const pilotPort = await freePort();
  const pilotOrigin = 'http://127.0.0.1:' + pilotPort;
  const syntheticToken = 'p'.repeat(43);
  const pilotExpires = new Date(Date.now() + 600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  logs = '';
  spawnError = undefined;
  server = spawn(
    process.execPath,
    [
      resolve('node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      String(pilotPort),
      '--persist-to',
      persist,
      '--config',
      resolve('tests/fixtures/mcp-pilot-local.toml'),
      '--var',
      'MCP_PILOT_TOKEN:' + syntheticToken,
      '--var',
      'MCP_PILOT_EXPIRES_AT:' + pilotExpires,
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  server.on('error', (e) => {
    spawnError = e;
  });
  for (const pipe of [server.stdout, server.stderr])
    pipe.on('data', (chunk) => {
      logs = (logs + chunk.toString()).slice(-12000);
    });
  try {
    let response;
    for (let i = 0; i < 120; i++) {
      if (spawnError || server.exitCode !== null) throw Error('MCP pilot worker exited');
      try {
        response = await fetch(pilotOrigin + '/health', { signal: AbortSignal.timeout(1000) });
        break;
      } catch {
        await sleep(250);
      }
    }
    assert.equal(response?.status, 404);
    const endpoint = new URL('/mcp', pilotOrigin);
    const ping = (token) =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
    assert.equal((await ping()).status, 401);
    assert.equal((await ping('q'.repeat(43))).status, 401);
    const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
    const client = new Client({ name: 'mcp-pilot-local-workerd', version: '1' });
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: (input, init) => {
        const request = new Request(input, init);
        const headers = new Headers(request.headers);
        headers.set('Authorization', 'Bearer ' + syntheticToken);
        return fetch(new Request(request, { headers }));
      },
    });
    try {
      await client.connect(transport);
      const discovered = (await client.listTools()).tools;
      assert.deepEqual(discovered.map((t) => t.name).sort(), [
        'get_event_details',
        'search_events',
        'search_scholarships',
      ]);
      const projectSchema = discovered.find((t) => t.name === 'search_events').inputSchema
        .properties.projectTags;
      assert.ok(projectSchema.items.enum.includes('go'));
      assert.ok(projectSchema.items.enum.includes('typescript'));
      // The client discovers the actual HTTP tool schema, sends only known tags
      // and bounded hard filters, and uses one of the existing three permits.
      const projectSearch = () =>
        client.callTool({
          name: 'search_events',
          arguments: {
            projectTags: ['go', 'typescript'],
            category: 'conference',
            limit: 2,
          },
        });
      const hit = await projectSearch();
      assert.equal(hit.isError ?? false, false);
      assert.equal(hit.structuredContent.hasNext, true);
      assert.deepEqual(
        hit.structuredContent.events.map((e) => e.slug),
        [visibleLater.slug, visibleSoon.slug],
      );
      assert.ok(hit.structuredContent.events.every((e) => e.canonical_url === null));
      assert.equal(hit.structuredContent.events[0].official_url, url + '/visible-later');
      assert.deepEqual(
        hit.structuredContent.events.map((e) => ({
          matched: e.project_fit.matched_tags,
          unmatched: e.project_fit.unmatched_project_tags,
          eligibility: e.project_fit.general_attendance_eligibility,
        })),
        [
          { matched: ['go', 'typescript'], unmatched: [], eligibility: 'unverified' },
          { matched: ['go'], unmatched: ['typescript'], eligibility: 'unverified' },
        ],
      );
      const scholarship = await client.callTool({
        name: 'search_scholarships',
        arguments: { limit: 1 },
      });
      assert.equal(scholarship.isError ?? false, false);
      assert.ok(Array.isArray(scholarship.structuredContent.events));
      const detail = await client.callTool({
        name: 'get_event_details',
        arguments: { slug: visible.slug },
      });
      assert.equal(detail.isError ?? false, false);
      assert.equal(detail.structuredContent.event.canonical_url, null);
      const exhausted = await projectSearch();
      assert.equal(exhausted.isError, true);
      assert.match(exhausted.structuredContent.error, /budget exhausted/);
      console.log(
        'Authenticated MCP pilot: official SDK projectTags ranking, null canonical, and real three-tool DO cap passed.',
      );
    } finally {
      await client.close();
    }
  } catch (e) {
    console.error(logs);
    throw e;
  }
} finally {
  try {
    await stopServer();
    await proxy?.dispose();
  } finally {
    await rm(persist, { recursive: true, force: true });
  }
}
