import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EDITORIAL_NOTE } from '../shared/catalog/editorial-attribution.mjs';
import { DatabaseSync } from 'node:sqlite';
import {
  validateEvent,
  officialUrl,
  instant,
  registrationStatus,
  supportStatus,
  InputError,
  requirePublishable,
} from '../shared/catalog/domain.mjs';
import { catalog } from '../shared/catalog/repository.mjs';
import { occurrenceAction, occurrenceStatus } from '../shared/catalog/occurrence-grants.mjs';
import {
  listPage,
  detailPage,
  listApi,
  detailApi,
  sitemapResponse,
  eventSchema,
} from '../shared/site/catalog-web.mjs';
import { commands, parseCommand } from '../workers/publisher/commands.mjs';
import { authorized, verifyRequest, handle, execute } from '../workers/publisher/index.mjs';
import { allowedSource, fetchOfficial, extractCandidates } from '../shared/sources/official.mjs';
import { discovery } from '../shared/discovery/candidates.mjs';
const schema = [
  '0001_catalog.sql',
  '0002_maintenance.sql',
  '0003_discovery.sql',
  '0004_publication_guard.sql',
  '0005_discovery_items.sql',
  '0006_review_evidence.sql',
  '0007_freshness.sql',
  '0008_program_observations.sql',
  '0009_observation_review.sql',
  '0010_editorial_notifications.sql',
  '0011_event_observation_queue.sql',
  '0012_remove_editorial_notifications.sql',
  '0013_review_confirmation_receipts.sql',
  '0014_community_shared_urls.sql',
  '0015_community_canonical_identity.sql',
  '0016_community_shared_url_lookup.sql',
  '0017_connpass_review_ingest.sql',
  '0018_connpass_import_state.sql',
  '0019_community_role_hints.sql',
  '0020_community_occurrence_grants.sql',
  '0021_independent_official_publication.sql',
]
  .map((name) => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'))
  .join('\n');
function database({ syntheticShared = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(schema);
  // Legacy tests use synthetic Discord-shared fixtures. Boundary tests disable this fixture-only trigger.
  if (syntheticShared)
    sqlite.exec(
      "CREATE TEMP TRIGGER fixture_shared AFTER INSERT ON event_revisions BEGIN INSERT OR IGNORE INTO community_shared_urls VALUES(json_extract(NEW.payload,'$.url'),NEW.created_at); END;",
    );
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          const statement = sqlite.prepare(sql);
          return {
            first: async () => statement.get(...args) ?? null,
            all: async () => ({ results: statement.all(...args) }),
            run: async () => ({ meta: { changes: statement.run(...args).changes } }),
            runSync: () =>
              /^SELECT/i.test(sql)
                ? { results: statement.all(...args) }
                : { meta: { changes: statement.run(...args).changes } },
          };
        },
      };
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const result = stmts.map((s) => s.runSync());
        sqlite.exec('COMMIT');
        return result;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    withSession() {
      return db;
    },
  };
  return { db, sqlite };
}
const fixture = (changes = {}) => ({
  name: 'Synthetic conference',
  url: 'https://events.example.net/conference',
  start: '2090-01-20T10:00+09:00',
  end: '2090-01-20T18:00+09:00',
  category: 'conference',
  format: 'offline',
  location: '大阪府',
  description: 'Synthetic description for testing',
  venue_name: 'Test Venue',
  street_address: '1-2-3',
  address_locality: '大阪市',
  address_region: '大阪府',
  address_country: 'JP',
  public_access: 'yes',
  listing_permission: 'yes',
  technical_relevance: 'yes',
  source_checked_at: '2025-01-01T10:00+09:00',
  support: 'yes',
  support_url: 'https://events.example.net/support',
  support_deadline: '2089-12-20T23:59+09:00',
  registration: 'open',
  ...changes,
});
const actor = '123456789012345678';
let id = 0;
const context = () => ({
  operationId: String(223456789012345678n + BigInt(++id)),
  actorId: actor,
  capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
});
const envFor = (db) => ({
  EVENTS_DB: db,
  CATALOG_ENABLED: 'true',
  PUBLIC_SITE_URL: 'https://community.example.net/',
  PUBLIC_INDEXABLE: 'true',
  PUBLIC_DISCORD_INVITE_CODE: 'test-code',
});
import { evidenceKeys } from '../shared/catalog/review.mjs';
const evidence = (e) =>
  Object.fromEntries(
    evidenceKeys(e).map((k) => [
      k,
      {
        url: k.startsWith('scholarship_programs.')
          ? e.scholarship_programs.find((p) => 'scholarship_programs.' + p.id === k).url
          : k.startsWith('support') && e.support_url
            ? e.support_url
            : e.url,
        checked_at: e.source_checked_at,
      },
    ]),
  );
const approve = async (c, slug, version, ctx) => {
  const v = await c.preview(slug);
  if (v.version !== version) throw new InputError('version');
  await c.confirmReview(slug, version, v.event, ctx, evidence(v.event));
  return c.action('approve', slug, version, ctx);
};
// Tests that require a surfaced publication explicitly attest that exact synthetic occurrence.
const grantFixture = async (db, slug) => {
  const ctx = context(),
    state = await occurrenceStatus(db, slug, ctx);
  return occurrenceAction(
    db,
    {
      action: 'grant',
      slug,
      version: state.published_version,
      publishedAt: state.published_at,
      priorSequence: state.sequence,
    },
    ctx,
  );
};
const req = (path) => new Request('https://community.example.net' + path);
test('input rejects unsafe URLs, invalid calendar dates, conflicts and unknown values', () => {
  for (const u of [
    'http://example.net',
    'https://localhost',
    'https://127.0.0.1',
    'https://a.internal',
    'https://user:password@example.net',
    'javascript:alert(1)',
  ])
    assert.throws(() => officialUrl(u), InputError);
  assert.throws(() => instant('2027-02-29T10:00+09:00', 'start'), InputError);
  assert.throws(() => instant('2027-01-01T10:00+14:30', 'start'), InputError);
  assert.throws(() => validateEvent(fixture({ end: '2089-01-01T10:00Z' })), InputError);
  assert.throws(() => validateEvent(fixture({ support_url: null })), InputError);
  assert.throws(() => validateEvent(fixture({ address_country: 'JPN' })), InputError);
  const e = validateEvent(
    fixture({ support: 'unknown', support_url: null, support_deadline: null }),
  );
  assert.equal(e.support, 'unknown');
  assert.equal(e.start_at, '2090-01-20T01:00:00.000Z');
});
test('deadline and event state are separate and unknown is not false', () => {
  const e = validateEvent(fixture({ deadline: '2089-12-10T12:00+09:00' }));
  assert.equal(registrationStatus(e, Date.parse('2089-12-01')), 'open');
  assert.equal(registrationStatus(e, Date.parse('2089-12-11')), 'closed');
  assert.equal(supportStatus(e, Date.parse('2089-12-21')), 'closed');
  assert.equal(
    registrationStatus({ ...e, event_status: 'cancelled' }, Date.parse('2089-01-01')),
    'closed',
  );
});
test('revision and publish lifecycle: draft invisible, edit preserves public revision, rejection and unpublish', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      addCtx = context(),
      created = await c.add(fixture(), addCtx);
    assert.equal(await c.get(created.slug), null);
    assert.equal((await c.list()).length, 0);
    assert.equal((await c.add(fixture(), addCtx)).replayed, true);
    assert.equal((await c.stats()).total, 1);
    await assert.rejects(c.add(fixture(), context()), InputError);
    const approved = await approve(c, created.slug, 1, context());
    assert.equal(approved.version, 1);
    assert.equal((await c.get(created.slug)).name, 'Synthetic conference');
    await c.edit(created.slug, 1, fixture({ name: 'Edited' }), context());
    assert.equal((await c.get(created.slug)).name, 'Synthetic conference');
    await assert.rejects(c.action('approve', created.slug, 1, context()), InputError);
    await c.action('reject', created.slug, 2, context());
    assert.equal((await c.get(created.slug)).name, 'Synthetic conference');
    await c.edit(created.slug, 2, fixture({ name: 'Approved correction' }), context());
    await approve(c, created.slug, 3, context());
    assert.equal((await c.get(created.slug)).name, 'Approved correction');
    const stopped = context();
    await c.action('unpublish', created.slug, 3, stopped);
    assert.equal((await c.action('unpublish', created.slug, 3, stopped)).replayed, true);
    assert.equal(await c.get(created.slug), null);
    assert.equal((await c.sitemapRows()).length, 0);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM events').get().n, 1);
  } finally {
    sqlite.close();
  }
});
test('concurrent add and edit converge without duplicate rows', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      a = context(),
      results = await Promise.allSettled([
        c.add(fixture(), a),
        c.add(fixture(), a),
        c.add(fixture(), context()),
      ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 2);
    assert.equal((await c.stats()).total, 1);
    const slug = results.find((x) => x.status === 'fulfilled').value.slug;
    const edits = await Promise.allSettled([
      c.edit(slug, 1, fixture({ name: 'A' }), context()),
      c.edit(slug, 1, fixture({ name: 'B' }), context()),
    ]);
    assert.equal(edits.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal((await c.preview(slug)).version, 2);
  } finally {
    sqlite.close();
  }
});
test('public HTML, API and sitemap never expose drafts or internal IDs; stop is immediately reflected', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      env = envFor(db),
      event = await c.add(
        fixture({
          name: '<script>alert(1)</script>',
          description: '</script><img src=x onerror=alert(1)>',
        }),
        context(),
      );
    const path = '/events/' + event.slug + '/';
    assert.equal((await detailPage(req(path), env, event.slug)).status, 404);
    await approve(c, event.slug, 1, context());
    await grantFixture(db, event.slug);
    const res = await detailPage(req(path), env, event.slug),
      html = await res.text();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(!html.includes(actor));
    assert.ok(!html.includes('operation_id'));
    assert.ok(html.includes('application/ld+json'));
    assert.ok(html.includes('\\u003c/script>'));
    const listed = await listApi(req('/api/events/'), env),
      body = await listed.json();
    assert.equal(body.events.length, 1);
    assert.ok(!('actor_id' in body.events[0]));
    assert.equal(body.events[0].editorial_note, EDITORIAL_NOTE);
    assert.equal(body.events[0].url, fixture().url);
    assert.ok(html.includes(EDITORIAL_NOTE));
    assert.ok(html.includes('出典：<a href="' + fixture().url));
    assert.equal((await detailApi(req(path), env, event.slug)).status, 200);
    const sitemap = await (
      await sitemapResponse(req('/sitemap.xml'), env, () => Response.error())
    ).text();
    assert.ok(sitemap.includes(path));
    const preview = await detailPage(
      new Request('https://preview.example.net' + path),
      env,
      event.slug,
    );
    assert.match(preview.headers.get('X-Robots-Tag'), /noindex/);
    await c.action('unpublish', event.slug, 1, context());
    assert.equal((await detailPage(req(path), env, event.slug)).status, 404);
    assert.equal((await detailApi(req(path), env, event.slug)).status, 404);
    assert.equal((await (await listApi(req('/api/events/'), env)).json()).events.length, 0);
    assert.ok(
      !(
        await (await sitemapResponse(req('/sitemap.xml'), env, () => Response.error())).text()
      ).includes(path),
    );
    assert.equal((await listPage(req('/events/'), { ...env, EVENTS_DB: undefined })).status, 503);
  } finally {
    sqlite.close();
  }
});
test('schema is conservative and only emits real complete physical venue candidates', () => {
  const e = validateEvent(fixture());
  assert.equal(eventSchema(e, 'https://community.example.net/events/test/')['@type'], 'Event');
  assert.equal(
    eventSchema({ ...e, format: 'online' }, 'https://community.example.net/events/test/'),
    null,
  );
  assert.equal(
    eventSchema({ ...e, street_address: null }, 'https://community.example.net/events/test/'),
    null,
  );
  assert.equal(
    eventSchema({ ...e, event_status: 'postponed' }, 'https://community.example.net/events/test/'),
    null,
  );
});
async function testDiscordSigner() {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const hex = (b) => Buffer.from(b).toString('hex');
  const publicKey = hex(await crypto.subtle.exportKey('raw', keys.publicKey));
  const now = Date.now(),
    ts = String(Math.floor(now / 1000));
  async function signed(payload, override) {
    const body = JSON.stringify(payload),
      sig = hex(
        await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(ts + body)),
      );
    return new Request('https://bot.example.net/interactions', {
      method: 'POST',
      headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts },
      body: override ?? body,
    });
  }
  return { now, publicKey, signed };
}
test('Discord signature, timestamp, role, channel, guild and command schema', async () => {
  const { now, publicKey, signed } = await testDiscordSigner();
  const app = '323456789012345678',
    guild = '423456789012345678',
    channel = '523456789012345678',
    role = '623456789012345678';
  const env = {
    DISCORD_PUBLIC_KEY: publicKey,
    DISCORD_APPLICATION_ID: app,
    DISCORD_GUILD_ID: guild,
    PUBLISHER_CHANNEL_IDS: channel,
    PUBLISHER_ROLE_IDS: role,
    PUBLISHER_ENABLED: 'true',
  };
  const ping = { type: 1, application_id: app };
  assert.equal((await verifyRequest(await signed(ping), publicKey, now)).type, 1);
  assert.equal(await verifyRequest(await signed(ping, '{}'), publicKey, now), null);
  assert.equal(await verifyRequest(await signed(ping), publicKey, now + 301000), null);
  assert.deepEqual(await (await handle(await signed(ping), env, {})).json(), { type: 1 });
  const i = {
    type: 2,
    application_id: app,
    id: '723456789012345678',
    guild_id: guild,
    channel_id: channel,
    member: { user: { id: actor }, roles: [role] },
    context: 0,
    data: { type: 1, name: 'event', options: [{ type: 1, name: 'stats' }] },
    token: 'test-token',
  };
  assert.equal(authorized(i, env), true);
  assert.equal(authorized({ ...i, guild_id: 'other' }, env), false);
  assert.equal(authorized({ ...i, member: { user: { id: actor }, roles: [] } }, env), false);
  assert.equal(parseCommand(i).name, 'stats');
  assert.ok(commands[0].options.every((c) => c.options.length <= 25));
  const { db, sqlite } = database();
  try {
    const waits = [];
    let response;
    const initial = await handle(
      await signed(i),
      { ...env, EVENTS_DB: db },
      {
        waitUntil(p) {
          waits.push(p);
        },
      },
      async (url, options) => {
        assert.equal(new URL(url).hostname, 'discord.com');
        response = JSON.parse(options.body);
        return new Response('', { status: 200 });
      },
    );
    assert.deepEqual(await initial.json(), { type: 5, data: { flags: 64 } });
    await Promise.all(waits);
    assert.match(response.content, /登録: 0/);
    assert.deepEqual(response.allowed_mentions, { parse: [] });
  } finally {
    sqlite.close();
  }
});
test('source fetching is allowlisted, bounded and never follows redirects', async () => {
  const policy = JSON.stringify([
    { origin: 'https://events.example.net', pathPrefix: '/conference' },
  ]);
  assert.equal(
    allowedSource('https://events.example.net/conference/123#details', policy),
    'https://events.example.net/conference/123',
  );
  for (const url of [
    'https://evil.example.net/conference',
    'https://events.example.net/conference-evil',
    'https://events.example.net/conference?token=x',
    'https://events.example.net/conference/%2fprivate',
    'https://127.0.0.1/conference',
  ])
    assert.throws(() => allowedSource(url, policy));
  const url = 'https://events.example.net/conference/123';
  await assert.rejects(
    fetchOfficial(url, policy, async (_, opts) => {
      assert.equal(opts.redirect, 'manual');
      return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/' } });
    }),
  );
  await assert.rejects(
    fetchOfficial(
      url,
      policy,
      async () =>
        new Response('x', {
          headers: { 'Content-Type': 'text/html', 'Content-Length': String(600000) },
        }),
    ),
  );
  const f = await fetchOfficial(
    url,
    policy,
    async () =>
      new Response(
        '<script type="application/ld+json">{"@graph":[{"@type":"Event","name":"Synthetic","startDate":"2090-01-20"}]}</script>',
        { headers: { 'Content-Type': 'text/html' } },
      ),
  );
  assert.equal(extractCandidates(f.text, f.url)[0].name, 'Synthetic');
  assert.deepEqual(extractCandidates('<script>alert(1)</script>', url), []);
});

import { calendar, rss, fold, feed } from '../shared/site/catalog-feeds.mjs';
import {
  checkSources,
  checkScholarshipSources,
  redactOldActors,
} from '../workers/publisher/maintenance.mjs';
test('feeds escape text, use stable UIDs, and disappear on unpublish', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      env = envFor(db),
      v = await c.add(
        fixture({ name: 'テスト,日本語;イベント <a>', description: 'A & B' }),
        context(),
      );
    assert.equal(
      (await (await feed(req('/events.ics'), env, 'ics')).text()).includes(v.slug),
      false,
    );
    await approve(c, v.slug, 1, context());
    const e = await c.get(v.slug),
      ical = calendar([e], env.PUBLIC_SITE_URL),
      xml = rss([e], env.PUBLIC_SITE_URL);
    assert.ok(ical.includes('UID:' + v.slug + '@community.example.net'));
    assert.ok(ical.includes('SUMMARY:テスト\\,日本語\\;イベント'));
    assert.ok(xml.includes('&lt;a&gt;'));
    assert.ok(xml.includes('A &amp; B'));
    assert.ok(xml.includes(EDITORIAL_NOTE));
    assert.ok(xml.includes('出典: ' + e.url));
    assert.ok(ical.replace(/\r\n /g, '').includes(EDITORIAL_NOTE));
    assert.ok(ical.replace(/\r\n /g, '').includes('出典: ' + e.url));
    assert.ok(
      fold('日本語'.repeat(50))
        .split('\r\n')
        .every((l) => Buffer.byteLength(l) <= 75),
    );
    await c.action('unpublish', v.slug, 1, context());
    assert.ok(!(await (await feed(req('/events.xml'), env, 'rss')).text()).includes(v.slug));
  } finally {
    sqlite.close();
  }
});
test('scheduled checks are opt-in, record suggestions without publishing changes', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([
        { origin: 'https://events.example.net', pathPrefix: '/conference' },
      ]),
    };
    let called = 0;
    const upstream = async () => {
      called++;
      return new Response(
        '{"@type":"Event","name":"Different","startDate":"2090-01-20T11:00+09:00"}',
        { headers: { 'Content-Type': 'application/json' } },
      );
    };
    assert.deepEqual(await checkSources(env, upstream), []);
    assert.equal(called, 0);
    assert.deepEqual(await checkSources({ ...env, SOURCE_CRON_ENABLED: 'true' }, upstream), [
      'possible_change',
    ]);
    assert.equal((await c.get(v.slug)).name, 'Synthetic conference');
    assert.equal((await c.preview(v.slug)).version, 1);
    assert.deepEqual(await checkSources({ ...env, SOURCE_CRON_ENABLED: 'true' }, upstream), []);
    assert.equal(called, 1);
    assert.equal(await redactOldActors(db, 1), false);
    assert.equal(await redactOldActors(db, 30, Date.now() + 31 * 86400000), true);
    assert.equal(
      sqlite.prepare('SELECT count(*) AS n FROM event_actions WHERE actor_id IS NOT NULL').get().n,
      0,
    );
    assert.equal((await c.get(v.slug)).name, 'Synthetic conference');
  } finally {
    sqlite.close();
  }
});
test('explicit message context only suggests public URL candidates', async () => {
  const i = {
    type: 2,
    data: {
      type: 3,
      name: '公開イベントURLを確認',
      target_id: 'selected',
      resolved: {
        messages: {
          selected: {
            content: 'private commentary https://events.example.net/conference https://127.0.0.1/',
          },
        },
      },
    },
    member: { user: { id: actor } },
    id: '723456789012345678',
  };
  const c = parseCommand(i),
    result = await execute(c, i, undefined);
  assert.match(result, /https:\/\/events\.example\.net\/conference/);
  assert.ok(!result.includes('private commentary'));
  assert.ok(!result.includes('127.0.0.1'));
});

import { classifyOfficial } from '../shared/catalog/taxonomy.mjs';
import { candidateUrl } from '../shared/discovery/candidates.mjs';
import { processOne } from '../shared/discovery/extract.mjs';
import { summaryApi } from '../shared/site/catalog-web.mjs';
test('classification proposals do not infer sensitive eligibility or support', () => {
  const v = classifyOfficial({ name: 'Go Conference / TypeScript / SRE' });
  assert.equal(v.category, 'conference');
  assert.deepEqual(v.tags, ['go', 'typescript', 'sre']);
  assert.equal(v.requiresReview, true);
  assert.equal(classifyOfficial({ name: 'ハッカソンとカンファレンス' }).category, null);
  assert.throws(() => validateEvent(fixture({ tags: ['unknown-tag'] })), InputError);
  assert.throws(
    () =>
      validateEvent(
        fixture({
          support: 'no',
          support_url: null,
          support_deadline: null,
          travel_support: 'yes',
        }),
      ),
    InputError,
  );
  assert.throws(() => officialUrl('https://events.example.net/?token=abc'), InputError);
});
test('catalog search and summary use only approved revisions and allowlisted categories', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      env = envFor(db),
      v = await c.add(
        fixture({ tags: ['go'], audiences: ['student'], fee_kind: 'free', networking: 'yes' }),
        context(),
      );
    assert.equal((await c.list({ tag: 'go' })).length, 0);
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    assert.equal(
      (
        await c.list({
          tag: 'go',
          audience: 'student',
          fee: 'free',
          networking: 'yes',
          q: 'Synthetic',
        })
      ).length,
      1,
    );
    assert.equal((await c.list({ tag: 'rust' })).length, 0);
    const result = await (await summaryApi(req('/api/events/summary'), env)).json();
    assert.equal(result.counts.conference, 1);
    const page = await listPage(req('/events/?q=Synthetic&tag=go&fee=free'), env);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Discordに参加/);
    const tracking = await listPage(req('/events/?utm_source=test'), env);
    const h = await tracking.text();
    assert.match(h, /rel="canonical" href="https:\/\/community\.example\.net\/events\/"/);
    assert.equal(tracking.headers.get('X-Robots-Tag'), null);
    assert.equal((await listPage(req('/events/?tag=bogus'), env)).status, 400);
    await c.edit(v.slug, 1, fixture({ tags: ['rust'] }), context());
    assert.equal((await c.list({ tag: 'go' })).length, 1);
    assert.equal((await c.list({ tag: 'rust' })).length, 0);
    await c.action('unpublish', v.slug, 2, context());
    assert.equal((await c.list({ tag: 'go' })).length, 0);
  } finally {
    sqlite.close();
  }
});
test('detail retains the original timezone, venue and student support moved out of list cards', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          start: '2090-01-20T00:10+14:00',
          end: '2090-01-20T17:00+14:00',
          deadline: '2090-01-19T18:00-05:00',
          location: 'Synthetic Island venue',
          address_country: 'KI',
          support_details: 'Synthetic travel support',
        }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    const response = await detailPage(req('/events/' + v.slug + '/'), envFor(db), v.slug);
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.match(page, /datetime="2090-01-19T10:10:00.000Z">2090-01-20 00:10\+14:00/);
    assert.match(page, /2090-01-19 18:00-05:00/);
    assert.match(page, /Synthetic Island venue/);
    assert.match(page, /Synthetic travel support/);
  } finally {
    sqlite.close();
  }
});

test('candidate service is disabled by default and never publishes or retains message content', async () => {
  const { db, sqlite } = database();
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    let now = Date.now();
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    const url = 'https://events.example.net/conference';
    await assert.rejects(discovery(db, { policy }).enqueue(url));
    assert.throws(() => candidateUrl(url + '?token=x', policy));
    const a = await s.enqueue(url + '?utm_source=discord#x'),
      b = await s.enqueue(url);
    assert.equal(a.id, b.id);
    assert.equal(b.created, false);
    const job = await s.claim();
    assert.equal(await s.claim(), null);
    now += 121000;
    const next = await s.claim();
    assert.equal(next.id, job.id);
    assert.notEqual(next.version, job.version);
    assert.equal(await s.complete(job, { candidates: [{ fields: { name: 'stale' } }] }), false);
    assert.equal(await s.fail(next, 'unavailable', true), true);
    assert.equal(await s.claim(), null);
    now += 600000;
    const outcome = await processOne(s, {
      policy,
      request: async () =>
        new Response(
          '{"@type":"Event","name":"Go Conference","startDate":"2090-01-20T10:00+09:00"}',
          { headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(outcome.status, 'review');
    const reviews = await s.review();
    assert.equal(reviews.length, 1);
    assert.equal(
      JSON.parse(reviews[0].result_json).candidates[0].classification.category,
      'conference',
    );
    assert.equal((await catalog(db).stats()).total, 0);
    assert.equal((await catalog(db).list()).length, 0);
    assert.equal(await s.reject(reviews[0].id, reviews[0].version), true);
    assert.equal((await s.review()).length, 0);
    now += 8 * 86400000;
    assert.equal(await s.purgeExpired(), 1);
  } finally {
    sqlite.close();
  }
});

test('candidate promotion atomically creates an unpublished review revision and is replay safe', async () => {
  const { db, sqlite } = database();
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const s = discovery(db, { policy, enabled: true });
    const candidate = await s.enqueue('https://events.example.net/conference'),
      job = await s.claim();
    assert.equal(
      await s.complete(job, {
        candidates: [{ fields: { name: 'Synthetic' } }],
        requiresReview: true,
      }),
      true,
    );
    const [review] = await s.review(),
      input = fixture({ source_checked_at: '2025-01-01T10:00+09:00', tags: ['go'] });
    await assert.rejects(
      s.promote(candidate.id, review.version, fixture({ source_checked_at: null }), context()),
      InputError,
    );
    const ctx = context();
    const p = await s.promote(candidate.id, review.version, input, ctx);
    assert.equal((await s.promote(candidate.id, review.version, input, ctx)).slug, p.slug);
    const c = catalog(db);
    assert.equal((await c.preview(p.slug)).state, 'REVIEW');
    assert.equal(await c.get(p.slug), null);
    assert.equal((await s.review()).length, 0);
    await approve(c, p.slug, 1, context());
    assert.deepEqual((await c.get(p.slug)).tags, ['go']);
  } finally {
    sqlite.close();
  }
});

test('failed candidates can be manually promoted to review drafts with bounded evidence and replay safety', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const service = discovery(db, { policy, enabled: true });
    const candidate = await service.enqueue('https://events.example.net/conference/manual');
    await service.fail(await service.claim(), 'unsupported');
    const [failed] = await service.failed();
    assert.deepEqual(Object.keys(failed).sort(), [
      'canonical_url',
      'error_code',
      'expires_at',
      'id',
      'version',
    ]);
    assert.equal(failed.error_code, 'unsupported');
    assert.equal(failed.id, candidate.id);
    await assert.rejects(service.failed({ limit: 51 }), InputError);
    await assert.rejects(service.failed({ offset: -1 }), InputError);
    const input = fixture({
      url: failed.canonical_url,
      source_checked_at: '2026-12-13T10:00+09:00',
    });
    const ctx = context();
    await assert.rejects(
      service.promoteManual(failed.id, failed.version, input, { ...ctx, capabilities: [] }),
      InputError,
    );
    await assert.rejects(
      service.promoteManual(
        failed.id,
        failed.version,
        { ...input, url: 'https://events.example.net/conference/other' },
        ctx,
      ),
      InputError,
    );
    await assert.rejects(
      service.promoteManual(failed.id, failed.version, { ...input, source_checked_at: null }, ctx),
      InputError,
    );
    const draft = await service.promoteManual(failed.id, failed.version, input, ctx);
    assert.equal((await service.failed()).length, 0);
    assert.equal((await catalog(db).preview(draft.slug)).state, 'REVIEW');
    assert.equal(await catalog(db).get(draft.slug), null);
    assert.deepEqual(await service.promoteManual(failed.id, failed.version, input, ctx), {
      slug: draft.slug,
      replayed: true,
    });
    await assert.rejects(
      service.promoteManual(failed.id, failed.version, { ...input, name: '別のイベント' }, ctx),
      InputError,
    );
    const evidence = sqlite.prepare('SELECT method,extraction_json FROM revision_evidence').get();
    assert.equal(evidence.method, 'manual-editor');
    assert.deepEqual(JSON.parse(evidence.extraction_json), { source_error: 'unsupported' });
    const c = catalog(db);
    await assert.rejects(c.action('approve', draft.slug, 1, context()), InputError);
    await c.edit(
      draft.slug,
      1,
      {
        listing_permission: 'yes',
        technical_relevance: 'yes',
        public_access: 'yes',
        source_checked_at: input.source_checked_at,
      },
      context(),
    );
    await approve(c, draft.slug, 2, context());
    assert.ok(await c.get(draft.slug));
    assert.equal(await catalog(db, { communityOnly: true }).get(draft.slug), null);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
  } finally {
    sqlite.close();
  }
});

test('failed candidate editor access is authenticated, opt-in, and bounded', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const service = discovery(db, { policy, enabled: true });
    const item = await service.enqueue('https://events.example.net/conference/editor');
    await service.fail(await service.claim(), 'unsupported');
    const token = 'x'.repeat(43);
    const env = {
      EVENTS_DB: db,
      EDITOR_ENABLED: 'true',
      EDITOR_DISCOVERY_ENABLED: 'true',
      EDITOR_ORIGIN: 'https://editor.example.net',
      EDITOR_ACTOR_ID: '123456789012345678',
      EDITOR_TOKEN: token,
      EDITOR_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: policy,
    };
    const call = (body, settings = env, auth = token) =>
      handleEditor(
        new Request(env.EDITOR_ORIGIN + '/editor', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        settings,
      );
    assert.equal((await call({ action: 'failedCandidates' }, env, 'y'.repeat(43))).status, 401);
    assert.equal(
      (await call({ action: 'failedCandidates' }, { ...env, EDITOR_DISCOVERY_ENABLED: 'false' }))
        .status,
      400,
    );
    assert.equal((await call({ action: 'failedCandidates', limit: 51 })).status, 400);
    const response = await call({ action: 'failedCandidates', limit: 20, offset: 0 });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).result[0].id, item.id);
  } finally {
    sqlite.close();
  }
});

test('manual candidate promotion stays replay-safe across races and expiry', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    let now = Date.now();
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const service = discovery(db, { policy, enabled: true, clock: () => now });
    const candidate = await service.enqueue('https://events.example.net/conference/race');
    await service.fail(await service.claim(), 'unsupported');
    const [failed] = await service.failed();
    assert.equal(failed.id, candidate.id);
    const input = fixture({ url: failed.canonical_url });
    const ctx = context();
    const retries = await Promise.all([
      service.promoteManual(failed.id, failed.version, input, ctx),
      service.promoteManual(failed.id, failed.version, input, ctx),
    ]);
    assert.equal(retries[0].slug, retries[1].slug);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM events').get().n, 1);
    now += 8 * 86400000;
    assert.equal(await service.purgeExpired(), 1);
    assert.equal(
      (await service.promoteManual(failed.id, failed.version, input, ctx)).slug,
      retries[0].slug,
    );

    const next = await service.enqueue('https://events.example.net/conference/concurrent');
    await service.fail(await service.claim(), 'unsupported');
    const [failedNext] = await service.failed();
    const competing = await Promise.allSettled([
      service.promoteManual(
        failedNext.id,
        failedNext.version,
        fixture({ url: failedNext.canonical_url }),
        context(),
      ),
      service.promoteManual(
        failedNext.id,
        failedNext.version,
        fixture({ url: failedNext.canonical_url }),
        context(),
      ),
    ]);
    assert.equal(competing.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM events').get().n, 2);
    assert.equal(next.state, 'DETECTED');
  } finally {
    sqlite.close();
  }
});

test('manual promotion of an existing event rolls back and leaves the failed candidate', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const service = discovery(db, { policy, enabled: true });
    const input = fixture();
    const existing = await catalog(db).add(input, context());
    const candidate = await service.enqueue(input.url);
    await service.fail(await service.claim(), 'unsupported');
    const [failed] = await service.failed();
    await assert.rejects(
      service.promoteManual(failed.id, failed.version, input, context()),
      InputError,
    );
    assert.equal((await service.failed())[0].id, candidate.id);
    assert.equal((await catalog(db).preview(existing.slug)).state, 'REVIEW');
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM events').get().n, 1);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_promotions').get().n, 0);
  } finally {
    sqlite.close();
  }
});
test('category pages and sitemap share explicit editorial index gates', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      env = envFor(db);
    for (let i = 0; i < 3; i++) {
      const v = await c.add(
        fixture({ url: 'https://events.example.net/conference/' + i }),
        context(),
      );
      await approve(c, v.slug, 1, context());
      await grantFixture(db, v.slug);
    }
    const path = '/conferences/',
      fixed = { category: 'conference' };
    const hidden = await listPage(req(path), env, fixed);
    assert.match(hidden.headers.get('X-Robots-Tag'), /noindex/);
    assert.ok(
      !(
        await (await sitemapResponse(req('/sitemap.xml'), env, () => Response.error())).text()
      ).includes(path),
    );
    const enabled = { ...env, CATALOG_INDEX_CATEGORIES: path };
    const visible = await listPage(req(path), enabled, fixed);
    assert.equal(visible.headers.get('X-Robots-Tag'), null);
    assert.ok(
      (
        await (await sitemapResponse(req('/sitemap.xml'), enabled, () => Response.error())).text()
      ).includes(path),
    );
  } finally {
    sqlite.close();
  }
});

test('category pages show their explanation, with a guide link, only when unfiltered', async () => {
  const { db, sqlite } = database();
  try {
    const env = envFor(db);
    const plain = await (
      await listPage(req('/conferences/'), env, { category: 'conference' })
    ).text();
    assert.ok(plain.includes('class="editorial-note"'));
    assert.ok(plain.includes('技術カンファレンスの選び方'));
    assert.ok(plain.includes('href="/guides/first-conference/"'));
    const filtered = await (
      await listPage(req('/conferences/?q=rust'), env, { category: 'conference' })
    ).text();
    assert.ok(!filtered.includes('class="editorial-note"'));
    const all = await (await listPage(req('/events/'), env, {})).text();
    assert.ok(all.includes('技術イベントを探すときの確認ポイント'));
  } finally {
    sqlite.close();
  }
});

test('guide routes enter the runtime sitemap only with the explicit indexing flag', async () => {
  const { db, sqlite } = database();
  try {
    const enabled = { ...envFor(db), PUBLIC_GUIDES_INDEXABLE: 'true' };
    const sitemap = await (
      await sitemapResponse(req('/sitemap.xml'), enabled, () => Response.error())
    ).text();
    assert.ok(sitemap.includes('https://community.example.net/guides/'));
    assert.ok(sitemap.includes('https://community.example.net/guides/student-support/'));

    const disabled = { ...enabled, PUBLIC_GUIDES_INDEXABLE: 'false' };
    const hidden = await (
      await sitemapResponse(req('/sitemap.xml'), disabled, () => Response.error())
    ).text();
    assert.ok(!hidden.includes('/guides/'));
  } finally {
    sqlite.close();
  }
});

test('mobile catalog navigation always links to guides independently from SEO indexing', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      event = await c.add(fixture(), context());
    await approve(c, event.slug, 1, context());
    await grantFixture(db, event.slug);
    const enabled = { ...envFor(db), PUBLIC_GUIDES_INDEXABLE: 'true' };
    const pageResponses = [
      await listPage(req('/events/'), enabled),
      await detailPage(req('/events/' + event.slug + '/'), enabled, event.slug),
      await naturalSearchPage(
        new Request('https://community.example.net/events/ai/', {
          method: 'POST',
          headers: {
            Origin: 'https://community.example.net',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ query: '大阪でGoの勉強会' }),
        }),
        { ...enabled, NATURAL_SEARCH_ENABLED: 'true' },
      ),
      await scholarshipReportPage(req('/scholarships/report/'), {
        ...enabled,
        SCHOLARSHIP_REPORT_ENABLED: 'true',
      }),
    ];
    for (const [index, response] of pageResponses.entries()) {
      assert.equal(response.status, 200, 'page ' + index);
      const page = await response.text();
      const nav = page.match(/<nav class="mobile-tabbar"[\s\S]*?<\/nav>/)?.[0] ?? '';
      assert.match(nav, /href="\/guides\/"/);
      assert.match(nav, /href="\/about\/"/);
      assert.match(nav, /href="https:\/\/discord\.gg\/test-code" data-tab="discord"/);
      assert.match(nav, /rel="noopener noreferrer"/);
      assert.match(nav, /data-tab="events" aria-current="page"/);
      assert.match(page, /<script src="\/mobile-tabs\.js" defer><\/script>/);
    }

    const disabled = await (await listPage(req('/events/'), envFor(db))).text();
    const disabledNav = disabled.match(/<nav class="mobile-tabbar"[\s\S]*?<\/nav>/)?.[0] ?? '';
    assert.match(disabledNav, /href="\/guides\/"/);
    assert.match(disabledNav, /href="\/about\/"/);
    assert.match(disabledNav, /href="https:\/\/discord\.gg\/test-code" data-tab="discord"/);
  } finally {
    sqlite.close();
  }
});

test('publication requires explicit listing permission, exact version review and reviewer identity', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture({ listing_permission: 'unknown' }), context());
    await assert.rejects(
      c.confirmReview(v.slug, 1, (await c.preview(v.slug)).event, context()),
      InputError,
    );
    await assert.rejects(c.action('approve', v.slug, 1, context()), InputError);
    await c.edit(v.slug, 1, fixture({ tags: ['go'] }), context());
    const current = await c.preview(v.slug);
    const reviewer = context();
    await assert.rejects(
      c.confirmReview(v.slug, 2, { ...current.event, name: 'wrong' }, reviewer),
      InputError,
    );
    await c.confirmReview(v.slug, 2, current.event, reviewer, evidence(current.event));
    await assert.rejects(
      c.action('approve', v.slug, 2, { ...context(), actorId: 'other-reviewer' }),
      InputError,
    );
    await c.action('approve', v.slug, 2, reviewer);
    await c.edit(v.slug, 2, { name: 'partial' }, context());
    const edited = await c.preview(v.slug);
    assert.deepEqual(edited.event.tags, ['go']);
    assert.equal(edited.event.source_checked_at, null);
    await c.emergencyUnpublish(v.slug, context());
    assert.equal(await c.get(v.slug), null);
  } finally {
    sqlite.close();
  }
});
test('database rejects direct publication without a current full review', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    assert.throws(
      () =>
        sqlite
          .prepare(
            "UPDATE events SET published_version=head_version,published_at=?,state='PUBLISHED' WHERE slug=?",
          )
          .run(new Date().toISOString(), v.slug),
      /publication review required/,
    );
  } finally {
    sqlite.close();
  }
});

test('source errors preserve retry semantics and classification uses description', async () => {
  const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]),
    url = 'https://events.example.net/conference';
  await assert.rejects(
    fetchOfficial(
      url,
      policy,
      async () => new Response('', { status: 429, headers: { 'Retry-After': '120' } }),
    ),
    (e) => e.code === 'rate_limited' && e.retryable && e.retryAfterMs === 120000,
  );
  await assert.rejects(
    fetchOfficial(url, policy, async () => new Response('', { status: 404 })),
    (e) => e.code === 'not_found' && !e.retryable,
  );
  const parsed = extractCandidates(
    '<!-- <script type="application/ld+json">{"@type":"Event","name":"Hidden"}</script> --><script type="application/ld+json">{"mainEntity":{"@type":"Event","name":"勉強会","description":"Kotlin と PHP"}}</script>',
    url,
  );
  assert.equal(parsed.length, 1);
  assert.deepEqual(classifyOfficial(parsed[0]).tags, ['kotlin', 'php']);
});
test('promotion receipt rejects changed inputs and survives candidate expiry', async () => {
  const { db, sqlite } = database();
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    let now = Date.now();
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    const a = await s.enqueue('https://events.example.net/conference');
    await s.complete(await s.claim(), { candidates: [{ fields: { name: 'Synthetic' } }] });
    const [v] = await s.review(),
      ctx = context(),
      input = fixture();
    const p = await s.promote(a.id, v.version, input, ctx);
    await assert.rejects(
      s.promote(a.id, v.version, { ...input, name: 'different' }, ctx),
      InputError,
    );
    await assert.rejects(s.promote(a.id, v.version, input, context()), InputError);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM revision_evidence').get().n, 1);
    now += 8 * 86400000;
    await s.purgeExpired();
    assert.equal((await s.promote(a.id, v.version, input, ctx)).slug, p.slug);
  } finally {
    sqlite.close();
  }
});

test('separate events on a single official page remain independently reviewable', async () => {
  const { db, sqlite } = database();
  try {
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const s = discovery(db, { policy, enabled: true });
    const a = await s.enqueue('https://events.example.net/conference');
    await s.complete(await s.claim(), {
      candidates: [{ fields: { name: 'First' } }, { fields: { name: 'Second' } }],
    });
    const [review] = await s.review();
    const first = fixture({ name: 'First' }),
      second = fixture({
        name: 'Second',
        start: '2090-01-21T10:00+09:00',
        end: '2090-01-21T18:00+09:00',
      });
    await assert.rejects(s.promote(a.id, review.version, first, context()), InputError);
    const firstCtx = context(),
      p = await s.promoteItem(a.id, review.version, 0, first, firstCtx);
    assert.equal((await s.review()).length, 1);
    const p2 = await s.promoteItem(a.id, review.version, 1, second, context());
    assert.notEqual(p.slug, p2.slug);
    assert.equal((await s.review()).length, 0);
    assert.equal((await s.promoteItem(a.id, review.version, 0, first, firstCtx)).slug, p.slug);
    assert.equal((await catalog(db).stats()).total, 2);
    assert.equal((await catalog(db).list()).length, 0);
  } finally {
    sqlite.close();
  }
});
test('host quota delays second request without consuming a retry', async () => {
  const { db, sqlite } = database();
  try {
    let now = Date.now();
    const policy = JSON.stringify([
      { origin: 'https://events.example.net', pathPrefix: '/conference' },
    ]);
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    await s.enqueue('https://events.example.net/conference/1');
    await s.enqueue('https://events.example.net/conference/2');
    const j = await s.claim();
    assert.equal(await s.reserveHost(j), true);
    await s.fail(j, 'not_found');
    const j2 = await s.claim();
    assert.equal(await s.reserveHost(j2), false);
    assert.equal(await s.claim(), null);
    now += 61000;
    const j3 = await s.claim();
    assert.equal(j3.id, j2.id);
    assert.equal(j3.attempts, 1);
    assert.equal(await s.reserveHost(j3), true);
  } finally {
    sqlite.close();
  }
});

test('stale discovery claims cannot reserve host quota or fetch an official URL', async () => {
  const { db, sqlite } = database();
  try {
    let now = Date.now();
    const url = 'https://events.example.net/conference/stale';
    const policy = JSON.stringify([{ origin: new URL(url).origin, pathPrefix: '/conference' }]);
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    await s.enqueue(url);
    const claimed = await s.claim();
    now += 120001;
    const current = await s.claim();
    assert.equal(current.id, claimed.id);
    assert.notEqual(current.lease_id, claimed.lease_id);
    assert.equal(await s.reserveHost(claimed), false);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_host_limits').get().n, 0);
    assert.equal(await s.reserveHost(current), true);
    assert.equal(sqlite.prepare('SELECT requests FROM discovery_host_limits').get().requests, 1);
    assert.equal(await s.fail(current, 'not_found'), true);
    now += 61000;
    assert.equal(await s.reserveHost(current), false);
    assert.equal(sqlite.prepare('SELECT requests FROM discovery_host_limits').get().requests, 1);
  } finally {
    sqlite.close();
  }
});
test('a claim expiring before host admission does not start network work', async () => {
  const { db, sqlite } = database();
  try {
    let now = Date.now();
    const url = 'https://events.example.net/conference/expired';
    const policy = JSON.stringify([{ origin: new URL(url).origin, pathPrefix: '/conference' }]);
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    await s.enqueue(url);
    const { processOne } = await import('../shared/discovery/extract.mjs');
    let calls = 0;
    const result = await processOne(
      {
        ...s,
        async claim() {
          const job = await s.claim();
          now += 120001;
          return job;
        },
      },
      {
        policy,
        request: async () => {
          calls++;
          return new Response('', { status: 404 });
        },
      },
    );
    assert.equal(result.status, 'deferred');
    assert.equal(calls, 0);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_host_limits').get().n, 0);
  } finally {
    sqlite.close();
  }
});

test('host quota response arriving after the lease deadline never starts a fetch', async () => {
  const { db, sqlite } = database();
  try {
    let now = Date.now();
    const url = 'https://events.example.net/conference/slow';
    const policy = JSON.stringify([{ origin: new URL(url).origin, pathPrefix: '/conference' }]);
    const slow = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...args) {
            const binding = statement.bind(...args);
            return {
              ...binding,
              async first() {
                const result = await binding.first();
                if (sql.startsWith('INSERT INTO discovery_host_limits')) now += 120001;
                return result;
              },
            };
          },
        };
      },
    };
    const s = discovery(slow, { policy, enabled: true, clock: () => now });
    await s.enqueue(url);
    const { processOne } = await import('../shared/discovery/extract.mjs');
    let calls = 0;
    const result = await processOne(s, {
      policy,
      request: async () => {
        calls++;
        return new Response('', { status: 404 });
      },
    });
    assert.equal(result.status, 'deferred');
    assert.equal(calls, 0);
    // The already committed reservation stays consumed: never refund an
    // uncertain request slot and thereby exceed the host's rate limit.
    assert.equal(sqlite.prepare('SELECT requests FROM discovery_host_limits').get().requests, 1);
  } finally {
    sqlite.close();
  }
});
test('candidate TTL expiring ahead of its lease disallows host reservation', async () => {
  const { db, sqlite } = database();
  try {
    let now = Date.now();
    const url = 'https://events.example.net/conference/ttl';
    const policy = JSON.stringify([{ origin: new URL(url).origin, pathPrefix: '/conference' }]);
    const s = discovery(db, { policy, enabled: true, clock: () => now });
    const candidate = await s.enqueue(url);
    sqlite
      .prepare('UPDATE discovery_candidates SET expires_at=? WHERE id=?')
      .run(new Date(now + 50).toISOString(), candidate.id);
    const job = await s.claim();
    now += 50;
    assert.equal(await s.reserveHost(job), false);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_host_limits').get().n, 0);
  } finally {
    sqlite.close();
  }
});

test('approval evidence is field-level, capability gated, and retained after review expiry', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context()),
      snap = await c.preview(v.slug),
      ctx = context();
    await assert.rejects(
      c.confirmReview(v.slug, 1, snap.event, { ...ctx, capabilities: [] }, evidence(snap.event)),
      InputError,
    );
    const incomplete = evidence(snap.event);
    delete incomplete.name;
    await assert.rejects(c.confirmReview(v.slug, 1, snap.event, ctx, incomplete), InputError);
    await c.confirmReview(v.slug, 1, snap.event, ctx, evidence(snap.event));
    await assert.rejects(
      c.action('approve', v.slug, 1, { ...ctx, capabilities: ['catalog:review'] }),
      InputError,
    );
    await c.action('approve', v.slug, 1, ctx);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM publication_evidence').get().n, 1);
    assert.throws(
      () => sqlite.prepare("UPDATE event_revisions SET payload='{}'").run(),
      /immutable revision/,
    );
    await assert.rejects(c.add(fixture({ name: 'wrong' }), ctx), InputError);
  } finally {
    sqlite.close();
  }
});
test('reusing add or edit operation id with a different payload fails', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      ctx = context(),
      v = await c.add(fixture(), ctx);
    await assert.rejects(c.add(fixture({ name: 'different' }), ctx), InputError);
    const editCtx = context();
    await c.edit(v.slug, 1, { name: 'edit' }, editCtx);
    assert.equal((await c.edit(v.slug, 1, { name: 'edit' }, editCtx)).replayed, true);
    await assert.rejects(c.edit(v.slug, 1, { name: 'other' }, editCtx), InputError);
  } finally {
    sqlite.close();
  }
});

test('source refresh compares end time and preserves separate support-page change candidates', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let supportBody = 'first';
    const upstream = async (url) =>
      url.endsWith('/support')
        ? new Response(supportBody, { headers: { 'Content-Type': 'text/html' } })
        : new Response(
            '{"@type":"Event","name":"Synthetic conference","startDate":"2090-01-20T10:00+09:00","endDate":"2090-01-20T18:00+09:00"}',
            { headers: { 'Content-Type': 'application/json' } },
          );
    const now = Date.now();
    assert.deepEqual(await checkSources(env, upstream, now), ['match']);
    supportBody = 'changed';
    assert.deepEqual(await checkSources(env, upstream, now + 25 * 3600000), ['possible_change']);
    assert.equal(
      sqlite.prepare('SELECT support_result FROM source_checks').get().support_result,
      'possible_change',
    );
    assert.equal((await c.preview(v.slug)).version, 1);
  } finally {
    sqlite.close();
  }
});
test('support deadline filtering, publication date and cancelled calendar entries are distinct', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    assert.equal(
      (await c.list({ support: 'deadline_future', now: Date.parse('2089-12-01') })).length,
      1,
    );
    assert.equal(
      (await c.list({ support: 'deadline_future', now: Date.parse('2090-01-01') })).length,
      0,
    );
    const first = (await c.get(v.slug)).first_published_at;
    await c.edit(v.slug, 1, fixture({ event_status: 'cancelled' }), context());
    await approve(c, v.slug, 2, context());
    await grantFixture(db, v.slug);
    assert.equal((await c.get(v.slug)).first_published_at, first);
    assert.equal((await c.list()).length, 0);
    assert.equal((await c.list({ when: 'calendar' })).length, 1);
    assert.ok(
      (await (await feed(req('/events.ics'), envFor(db), 'ics')).text()).includes(
        'STATUS:CANCELLED',
      ),
    );
  } finally {
    sqlite.close();
  }
});

import { handleMcp } from '../shared/mcp/server.mjs';
import { validateArgs, jstDate } from '../shared/mcp/contract.mjs';
test('MCP read-only protocol and public projection lifecycle', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          tags: ['go'],
          travel_support: 'yes',
          vocational_eligible: 'yes',
          scholarship_programs: [
            {
              id: 'travel',
              name: 'Travel',
              url: 'https://events.example.net/support',
              travel_support: 'yes',
              vocational_eligible: 'yes',
            },
          ],
        }),
        context(),
      );
    const limiter = { limit: async () => ({ success: true }) };
    const env = {
      ...envFor(db),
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
    const call = (method, params = {}, extra = {}, id = 1) =>
      handleMcp(
        new Request('https://mcp.example.net/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...extra,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        }),
        env,
      );
    const readRpc = async (response) => {
      const raw = await response.text();
      if (response.headers.get('Content-Type')?.includes('text/event-stream')) {
        const line = raw.split(/\r?\n/).find((x) => x.startsWith('data:'));
        assert.ok(line, raw);
        return JSON.parse(line.slice(5));
      }
      return JSON.parse(raw);
    };
    const hello = await readRpc(
      await call('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      }),
    );
    assert.equal(hello.result.protocolVersion, '2025-11-25');
    const list = await readRpc(await call('tools/list'));
    assert.equal(list.result.tools.length, 3);
    const search = async () =>
      (
        await readRpc(
          await call('tools/call', {
            name: 'search_scholarships',
            arguments: {
              tag: 'go',
              travelSupport: true,
              vocationalEligible: true,
              prefecture: '大阪府',
            },
          }),
        )
      ).result.structuredContent;
    assert.equal((await search()).events.length, 0);
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    const hits = await search();
    assert.equal(hits.events.length, 1);
    assert.deepEqual(hits.events[0].matching_scholarship_ids, ['travel']);
    assert.equal(
      hits.events[0].canonical_url,
      'https://community.example.net/events/' + v.slug + '/',
    );
    assert.ok(!Object.hasOwn(hits.events[0], 'actor_id'));
    assert.equal((await call('tools/list', {}, { Origin: 'https://evil.example' })).status, 403);
    assert.ok(!(await call('tools/list', {}, { 'MCP-Protocol-Version': 'invalid' })).ok);
    const quota = await readRpc(
      await handleMcp(
        new Request('https://mcp.example.net/mcp', {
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
        {
          ...env,
          MCP_BUDGET: {
            idFromName: () => 1,
            get: () => ({ fetch: async () => new Response(null, { status: 429 }) }),
          },
        },
      ),
    );
    assert.equal(quota.result.isError, true);
    assert.match(quota.result.structuredContent.error, /budget exhausted/);
    const invalid = await readRpc(
      await call('tools/call', { name: 'search_events', arguments: { sql: 'select *' } }),
    );
    assert.ok(invalid.error || invalid.result?.isError);
    await c.emergencyUnpublish(v.slug, context());
    assert.equal((await search()).events.length, 0);
    const detail = await readRpc(
      await call('tools/call', { name: 'get_event_details', arguments: { slug: v.slug } }),
    );
    assert.equal(detail.result.isError, true);
    assert.equal(
      (
        await handleMcp(new Request('https://mcp.example.net/mcp'), {
          ...env,
          MCP_ENABLED: 'false',
        })
      ).status,
      404,
    );
    assert.equal((await handleMcp(new Request('https://mcp.example.net/mcp'), env)).status, 405);
    const post = (body, headers = {}) =>
      new Request('https://mcp.example.net/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers,
        },
        body,
      });
    const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(
      (await handleMcp(post(rpc), { ...env, MCP_RELEASE_APPROVED: 'false' })).status,
      404,
    );
    assert.equal((await handleMcp(post(rpc), { ...env, MCP_RATE_LIMIT: undefined })).status, 503);
    assert.equal(
      (
        await handleMcp(post(rpc), {
          ...env,
          MCP_CLIENT_LIMIT: { limit: async () => ({ success: false }) },
        })
      ).status,
      429,
    );
    assert.equal((await handleMcp(post(rpc, { Host: 'evil.example' }), env)).status, 403);
    assert.equal((await handleMcp(post(' '.repeat(16385)), env)).status, 413);
    assert.equal((await handleMcp(post(rpc, { 'Content-Type': 'text/plain' }), env)).status, 415);
  } finally {
    sqlite.close();
  }
});
test('MCP input dates and limits fail closed', () => {
  assert.equal(jstDate('2027-01-01'), '2026-12-31T15:00:00.000Z');
  assert.throws(() => jstDate('2027-02-30'));
  for (const x of [
    { limit: 100 },
    { page: 21 },
    { travelSupport: false },
    { prefecture: '大阪' },
    { q: ' ' },
    { startDate: '2027-02-01', endDate: '2027-01-01' },
  ])
    assert.throws(() => validateArgs('search_events', x));
});

import { naturalSearchPage } from '../shared/site/catalog-web.mjs';
test('natural language preview never silently relaxes unsupported constraints or enables by default', async () => {
  const { db, sqlite } = database();
  try {
    const env = { ...envFor(db), NATURAL_SEARCH_ENABLED: 'true' };
    const post = (q) =>
      new Request('https://community.example.net/events/ai/', {
        method: 'POST',
        headers: {
          Origin: 'https://community.example.net',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query: q }),
      });
    assert.equal((await naturalSearchPage(req('/events/ai/'), envFor(db))).status, 404);
    const yes = await naturalSearchPage(post('大阪でGoの勉強会'), env);
    assert.equal(yes.status, 200);
    assert.match(yes.headers.get('X-Robots-Tag'), /noindex/);
    assert.match(await yes.text(), /country=JP/);
    const no = await naturalSearchPage(post('学生限定のハッカソン'), env);
    assert.doesNotMatch(await no.text(), /この条件で検索する/);
    const xss = await naturalSearchPage(post('<script>alert(1)</script>'), env);
    assert.doesNotMatch(await xss.text(), /<script>alert/);
  } finally {
    sqlite.close();
  }
});

test('search refinements preserve and expose every active condition', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture({ name: 'Go勉強会', category: 'meetup', tags: ['go'] }), context());
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    const env = envFor(db),
      path =
        '/events/?country=JP&category=meetup&prefecture=%E5%A4%A7%E9%98%AA%E5%BA%9C&tag=go&startDate=2090-01-01&endDate=2090-02-01';
    const html = await (await listPage(req(path), env)).text();
    for (const [name, value] of [
      ['category', 'meetup'],
      ['tag', 'go'],
      ['startDate', '2090-01-01'],
      ['endDate', '2090-02-01'],
    ])
      assert.ok(html.includes('name="' + name + '" value="' + value + '"'), name);
    // Previously these conditions were hidden, so an incompatible new region could
    // not be corrected in the form. Both are now editable and retained by default.
    assert.match(html, /name="country"[^>]*>.*?<option value="JP" selected>/s);
    assert.match(html, /name="prefecture"[^>]*>.*?<option value="大阪府" selected>/s);
    assert.match(html, /都道府県：大阪府/);
    assert.match(html, /技術分野：Go/);
    assert.match(html, /開催日（この日より前）：2090-02-01/);
    const conference = html.match(/<a[^>]+href="([^"]+)"[^>]*>カンファレンス<\/a>/);
    assert.ok(conference);
    const link = new URL(conference[1].replaceAll('&amp;', '&'), 'https://community.example.net');
    assert.equal(link.searchParams.get('category'), 'conference');
    assert.equal(link.searchParams.get('prefecture'), '大阪府');
    assert.equal(link.searchParams.get('tag'), 'go');
    assert.equal(link.searchParams.get('endDate'), '2090-02-01');
    const empty = await (await listPage(req('/events/?q=not-a-match'), env)).text();
    assert.match(empty, /この条件に合う掲載イベントはありません/);
    assert.match(empty, /すべての掲載イベントを見る/);
    const detail = await (await detailPage(req('/events/' + v.slug + '/'), env, v.slug)).text();
    assert.match(detail, /募集状況/);
    assert.match(detail, /参加費<\/dt><dd>未確認/);
    assert.match(detail, /公式サイトで詳細を確認/);
    assert.match(detail, /data-analytics-event="official-event"/);
    const post = new Request('https://community.example.net/events/ai/', {
      method: 'POST',
      headers: {
        Origin: 'https://community.example.net',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ query: '大阪でGoの勉強会' }),
    });
    const preview = await (
      await naturalSearchPage(post, { ...env, NATURAL_SEARCH_ENABLED: 'true' })
    ).text();
    assert.match(preview, /<dt>都道府県<\/dt><dd>大阪府/);
    assert.match(preview, /<dt>技術分野<\/dt><dd>Go/);
  } finally {
    sqlite.close();
  }
});

test('scholarship predicates must match the same approved program', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    const a = {
        id: 'travel',
        name: 'Travel',
        url: 'https://events.example.net/support/travel',
        travel_support: 'yes',
        vocational_eligible: 'no',
        deadline: '2089-12-20T23:59+09:00',
      },
      b = {
        id: 'ticket',
        name: 'Ticket',
        url: 'https://events.example.net/support/ticket',
        travel_support: 'no',
        vocational_eligible: 'yes',
      };
    const v = await c.add(
      fixture({ scholarship_programs: [a, b], travel_support: 'yes', vocational_eligible: 'yes' }),
      context(),
    );
    await approve(c, v.slug, 1, context());
    assert.equal((await c.list({ travelSupport: true, vocationalEligible: true })).length, 0);
    assert.equal((await c.list({ travelSupport: true })).length, 1);
    await c.edit(
      v.slug,
      1,
      fixture({ scholarship_programs: [{ ...a, vocational_eligible: 'yes' }, b] }),
      context(),
    );
    assert.equal((await c.list({ travelSupport: true, vocationalEligible: true })).length, 0);
    await approve(c, v.slug, 2, context());
    assert.equal(
      (await c.list({ travelSupport: true, vocationalEligible: true, support: 'deadline_future' }))
        .length,
      1,
    );
    await c.emergencyUnpublish(v.slug, context());
    assert.equal((await c.list({ travelSupport: true })).length, 0);
  } finally {
    sqlite.close();
  }
});

test('program IDs must be strings, unique and tied to their own official URL', () => {
  const p = { name: 'Program', url: 'https://events.example.net/support' };
  for (const ids of [[123], ['123', 123], [['travel']], ['travel', 'travel']])
    assert.throws(
      () => validateEvent(fixture({ scholarship_programs: ids.map((id) => ({ ...p, id })) })),
      InputError,
    );
  assert.equal(
    validateEvent(fixture({ support_url: null, scholarship_programs: [{ ...p, id: 'travel' }] }))
      .scholarship_programs.length,
    1,
  );
});
test('broad topic includes child tags but exact technology never matches siblings', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    const a = await c.add(fixture({ tags: ['webgl'] }), context());
    await approve(c, a.slug, 1, context());
    assert.equal((await c.list({ tag: 'graphics' })).length, 1);
    assert.equal((await c.list({ tag: 'webgpu' })).length, 0);
    assert.equal((await c.list({ tag: 'webgl' })).length, 1);
  } finally {
    sqlite.close();
  }
});

test('public history only contains approvals and never previous values or drafts', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    assert.deepEqual(await c.changes(v.slug, 1), []);
    await approve(c, v.slug, 1, context());
    assert.deepEqual((await c.changes(v.slug, 1))[0].kinds, ['published']);
    await c.edit(
      v.slug,
      1,
      { fee: 'private draft marker', source_checked_at: '2025-01-01T10:00+09:00' },
      context(),
    );
    assert.deepEqual((await c.changes(v.slug, 1))[0].kinds, ['published']);
    await approve(c, v.slug, 2, context());
    const history = await c.changes(v.slug, 2);
    assert.deepEqual(history[0].kinds, ['fee']);
    assert.ok(!JSON.stringify(history).includes('private draft marker'));
    await c.emergencyUnpublish(v.slug, context());
    assert.deepEqual(await c.changes(v.slug, 2), []);
    assert.equal(
      (await detailPage(req('/events/' + v.slug + '/'), envFor(db), v.slug)).status,
      404,
    );
  } finally {
    sqlite.close();
  }
});
test('program observation is revision-bound and changed state stays pending', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          scholarship_programs: [
            { id: 'travel', name: 'Travel', url: 'https://events.example.net/support/travel' },
          ],
        }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let text = 'first';
    const upstream = async () => new Response(text, { headers: { 'Content-Type': 'text/html' } });
    const now = Date.now();
    assert.deepEqual(await checkScholarshipSources(env, upstream, now), ['baseline']);
    text = 'changed';
    assert.deepEqual(await checkScholarshipSources(env, upstream, now + 25 * 3600000), [
      'possible_change',
    ]);
    assert.deepEqual(await checkScholarshipSources(env, upstream, now + 50 * 3600000), [
      'unchanged_candidate',
    ]);
    assert.equal(
      sqlite.prepare('SELECT pending_change FROM scholarship_source_checks').get().pending_change,
      1,
    );
    assert.equal((await c.get(v.slug)).revision, 1);
    await c.emergencyUnpublish(v.slug, context());
    assert.deepEqual(await checkScholarshipSources(env, upstream, now + 75 * 3600000), []);
  } finally {
    sqlite.close();
  }
});

import { scholarshipReportPage } from '../shared/site/catalog-web.mjs';
test('report uses only approved domestic current catalog and separate program counts', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      p = {
        id: 'travel',
        name: 'Travel',
        url: 'https://events.example.net/support/travel',
        travel_support: 'yes',
        vocational_eligible: 'yes',
      };
    const a = await c.add(fixture({ scholarship_programs: [p] }), context());
    assert.equal((await c.scholarshipReport()).events, 0);
    await approve(c, a.slug, 1, context());
    const b = await c.add(
      fixture({ url: 'https://events.example.net/other', address_country: 'US' }),
      context(),
    );
    await approve(c, b.slug, 1, context());
    const report = await c.scholarshipReport();
    assert.equal(report.events, 1);
    assert.equal(report.programs, 1);
    assert.equal(report.travel_vocational, 1);
    assert.equal(
      (await scholarshipReportPage(req('/scholarships/report/'), envFor(db))).status,
      404,
    );
    const result = await scholarshipReportPage(req('/scholarships/report/'), {
      ...envFor(db),
      SCHOLARSHIP_REPORT_ENABLED: 'true',
    });
    assert.equal(result.status, 200);
    assert.match(result.headers.get('X-Robots-Tag'), /noindex/);
    assert.match(await result.text(), /国内全体の統計ではありません/);
    await c.emergencyUnpublish(a.slug, context());
    assert.equal((await c.scholarshipReport()).events, 0);
  } finally {
    sqlite.close();
  }
});

import { changeKinds } from '../shared/catalog/changes.mjs';
test('public history ignores order and absent empty collections, includes postal code', () => {
  const a = { id: 'a', name: 'A' },
    b = { id: 'b', name: 'B' };
  assert.deepEqual(
    changeKinds(
      { scholarship_programs: [a, b], tags: ['go', 'rust'] },
      { scholarship_programs: [b, a], tags: ['rust', 'go'] },
    ),
    [],
  );
  assert.deepEqual(changeKinds({}, { scholarship_programs: [] }), []);
  assert.deepEqual(changeKinds({ postal_code: '123' }, { postal_code: '234' }), ['venue']);
});
test('pending observation carries to unrelated approval and requires exact reviewer acknowledgement', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      p = { id: 'travel', name: 'Travel', url: 'https://events.example.net/support/travel' };
    const v = await c.add(fixture({ scholarship_programs: [p] }), context());
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let body = 'first';
    const upstream = async () => new Response(body, { headers: { 'Content-Type': 'text/html' } });
    const now = Date.now() - 26 * 3600000;
    await checkScholarshipSources(env, upstream, now);
    body = 'changed';
    await checkScholarshipSources(env, upstream, now + 25 * 3600000);
    assert.equal((await c.get(v.slug)).scholarship_recheck_required, true);
    await c.edit(
      v.slug,
      1,
      { description: 'New description', source_checked_at: '2025-01-01T10:00+09:00' },
      context(),
    );
    await approve(c, v.slug, 2, context());
    const [q] = await c.observationQueue();
    assert.equal(q.revision, 2);
    assert.equal(q.pending_change, 1);
    const input = {
      program_id: q.program_id,
      content_hash: q.content_hash,
      source_url: q.source_url,
      observed_at: q.checked_at,
      verified_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    };
    await assert.rejects(
      c.resolveObservation(v.slug, 2, { ...input, content_hash: 'a'.repeat(64) }, context()),
      InputError,
    );
    const ctx = context();
    await c.resolveObservation(v.slug, 2, input, ctx);
    assert.equal((await c.resolveObservation(v.slug, 2, input, ctx)).replayed, true);
    assert.equal((await c.observationQueue()).length, 0);
    assert.equal((await c.get(v.slug)).scholarship_recheck_required, false);
    assert.equal(
      sqlite.prepare('SELECT count(*) n FROM scholarship_observation_resolutions').get().n,
      1,
    );
  } finally {
    sqlite.close();
  }
});

import { handleEditor } from '../workers/editor/index.mjs';
test('private editor authenticates and separates exact review from publication', async () => {
  const { db, sqlite } = database();
  try {
    const token = 'a'.repeat(43),
      env = {
        EVENTS_DB: db,
        EDITOR_ENABLED: 'true',
        EDITOR_ORIGIN: 'https://editor.example.net',
        EDITOR_ACTOR_ID: 'operator-1',
        EDITOR_TOKEN: token,
        EDITOR_RATE_LIMIT: { limit: async () => ({ success: true }) },
      };
    const call = (body, auth = token, extra = {}, settings = env) =>
      handleEditor(
        new Request('https://editor.example.net/editor', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + auth,
            'Content-Type': 'application/json',
            ...extra,
          },
          body: JSON.stringify(body),
        }),
        settings,
      );
    const result = async (body) => {
      const r = await call(body);
      assert.equal(r.status, 200);
      return (await r.json()).result;
    };
    assert.equal((await call({ action: 'stats' }, 'b'.repeat(43))).status, 401);
    assert.equal(
      (await call({ action: 'stats' }, token, { Origin: 'https://editor.example.net' })).status,
      403,
    );
    assert.equal((await call({ action: 'stats', actorId: 'evil' })).status, 400);
    assert.equal(
      (await call({ action: 'stats' }, token, {}, { ...env, EDITOR_ENABLED: 'false' })).status,
      404,
    );
    const v = await result({ action: 'add', event: fixture(), operationId: 'add-1' });
    const c = catalog(db);
    assert.equal(await c.get(v.slug), null);
    assert.equal(
      (await call({ action: 'approve', slug: v.slug, version: 1, operationId: 'approve-early' }))
        .status,
      400,
    );
    const p = await result({ action: 'preview', slug: v.slug });
    await result({
      action: 'confirm',
      slug: v.slug,
      version: 1,
      event: p.event,
      sources: evidence(p.event),
      operationId: 'confirm-1',
    });
    await result({ action: 'approve', slug: v.slug, version: 1, operationId: 'approve-1' });
    assert.equal((await c.get(v.slug)).name, fixture().name);
    await result({ action: 'unpublish', slug: v.slug, operationId: 'stop-1' });
    assert.equal(await c.get(v.slug), null);
  } finally {
    sqlite.close();
  }
});

test('event source checks reserve one oldest slot and prioritize due deadlines', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    const now = Date.parse('2089-12-01T00:00:00Z');
    const origin = 'https://events.example.net';
    const byName = (name) => origin + '/conference/' + name;
    const near = '2089-12-05T23:59+09:00';
    const add = async (name, ageHours, extra = {}, publish = true) => {
      const v = await c.add(
        fixture({
          name,
          url: byName(name),
          support: 'no',
          support_url: null,
          support_deadline: null,
          ...extra,
        }),
        context(),
      );
      if (!publish) return;
      await approve(c, v.slug, 1, context());
      sqlite
        .prepare(
          "INSERT INTO source_checks(event_id,revision,checked_at,result) SELECT id,published_version,?,'match' FROM events WHERE slug=?",
        )
        .run(new Date(now - ageHours * 3600000).toISOString(), v.slug);
    };
    for (let i = 0; i < 5; i++) await add('normal-' + i, 100 - i);
    await add('registration', 52, { deadline: near });
    await add('legacy-support', 51, {
      support: 'yes',
      support_url: byName('legacy-support'),
      support_deadline: near,
    });
    await add('program-support', 50, {
      support: 'yes',
      scholarship_programs: [
        { id: 'p1', name: 'Program', url: byName('program-support'), deadline: near },
      ],
    });
    await add('urgent-4', 49, { deadline: near });
    await add('urgent-5', 48, { deadline: near });
    await add('urgent-6', 47, { deadline: near });
    await add('fresh', 1, { deadline: near });
    await add('draft', 99, { deadline: near }, false);
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin, pathPrefix: '/conference' }]),
    };
    const requested = [];
    const upstream = async (url) => {
      const name = new URL(url).pathname.split('/').at(-1);
      requested.push(name);
      return Response.json({ '@type': 'Event', name, startDate: '2090-01-20T10:00+09:00' });
    };
    assert.deepEqual(await checkSources(env, upstream, now), Array(5).fill('match'));
    assert.deepEqual(requested, [
      'normal-0',
      'registration',
      'legacy-support',
      'program-support',
      'urgent-4',
    ]);
    requested.length = 0;
    await checkSources(env, upstream, now);
    assert.deepEqual(requested, ['normal-1', 'urgent-5', 'urgent-6', 'normal-2', 'normal-3']);
    requested.length = 0;
    await checkSources(env, upstream, now);
    assert.deepEqual(requested, ['normal-4']);
  } finally {
    sqlite.close();
  }
});

test('oldest-due reservation prevents distant scholarship starvation', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      now = Date.parse('2089-12-01T00:00:00Z');
    const mk = (i) => ({
      id: 'p' + i,
      name: 'Program ' + i,
      url: 'https://events.example.net/support/' + i,
      deadline: i === 15 ? '2089-12-31T23:59+09:00' : '2089-12-07T23:59+09:00',
    });
    for (let i = 0; i < 2; i++) {
      const v = await c.add(
        fixture({
          url: 'https://events.example.net/conference/' + i,
          scholarship_programs: Array.from({ length: 8 }, (_, j) => mk(i * 8 + j)),
        }),
        context(),
      );
      await approve(c, v.slug, 1, context());
    }
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    for (let i = 0; i < 24; i++)
      await checkScholarshipSources(
        env,
        async () => new Response('same', { headers: { 'Content-Type': 'text/html' } }),
        now + i * 6 * 3600000,
      );
    assert.ok(
      sqlite.prepare("SELECT 1 FROM scholarship_source_checks WHERE program_id='p15'").get(),
    );
  } finally {
    sqlite.close();
  }
});

test('real-event editorial files validate but cannot be published without review', () => {
  for (const id of [
    'php-kansai-2026',
    'janog59',
    'sre-kaigi-2027',
    'osc-osaka-2027',
    'gophercon-japan-2027',
    'pycon-shizuoka-2027',
  ]) {
    const cmd = JSON.parse(
      readFileSync(new URL('../editorial/drafts/' + id + '.json', import.meta.url), 'utf8'),
    );
    assert.equal(cmd.action, 'add');
    const event = validateEvent(cmd.event);
    assert.equal(event.listing_permission, 'unknown');
    assert.equal(event.source_checked_at, null);
    assert.throws(() => requirePublishable(event), InputError);
    if (event.scholarship_programs.length)
      assert.equal(supportStatus(event, Date.parse('2026-12-10T03:00:00Z')), 'closed');
  }
});
test('legacy event and aggregate source changes remain in private review queue for the published revision', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let name = 'Changed';
    const now = Date.now() - 26 * 3600000;
    const upstream = async (url) =>
      new Response(
        url.endsWith('/support')
          ? 'support page'
          : JSON.stringify({ '@type': 'Event', name, startDate: '2090-01-20T10:00+09:00' }),
        {
          headers: { 'Content-Type': url.endsWith('/support') ? 'text/html' : 'application/json' },
        },
      );
    await checkSources(env, upstream, now);
    name = fixture().name;
    await checkSources(env, upstream, now + 25 * 3600000);
    const [q] = await c.eventObservationQueue();
    assert.equal(q.slug, v.slug);
    assert.equal(q.pending_event_change, 1);
    assert.equal(q.result, 'match');
    assert.equal((await c.get(v.slug)).event_recheck_required, true);
    await c.emergencyUnpublish(v.slug, context());
    assert.equal((await c.eventObservationQueue()).length, 0);
  } finally {
    sqlite.close();
  }
});

test('editorial queue remains available without the removed notification table', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    const v = await c.add(fixture(), context());
    assert.ok((await c.reviewList()).some((x) => x.slug === v.slug));
    assert.equal(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='editorial_notification_runs'",
        )
        .get(),
      undefined,
    );
  } finally {
    sqlite.close();
  }
});

test('overlapping scholarship checks cannot overwrite an acknowledged observation', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          scholarship_programs: [
            { id: 'travel', name: 'Travel', url: 'https://events.example.net/support/travel' },
          ],
        }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    const now = Date.now() - 26 * 3600000,
      at = now + 25 * 3600000,
      html = (body) => new Response(body, { headers: { 'Content-Type': 'text/html' } });
    await checkScholarshipSources(env, async () => html('first'), now);
    let release, started;
    const gate = new Promise((r) => {
        release = r;
      }),
      ready = new Promise((r) => {
        started = r;
      });
    const delayed = checkScholarshipSources(
      env,
      async () => {
        started();
        await gate;
        return html('changed');
      },
      at,
    );
    await ready;
    try {
      assert.deepEqual(await checkScholarshipSources(env, async () => html('changed'), at), [
        'possible_change',
      ]);
      const [q] = await c.observationQueue();
      await c.resolveObservation(
        v.slug,
        1,
        {
          program_id: q.program_id,
          content_hash: q.content_hash,
          source_url: q.source_url,
          observed_at: q.checked_at,
          verified_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        },
        context(),
      );
    } finally {
      release();
    }
    assert.deepEqual(await delayed, ['superseded']);
    assert.equal((await c.observationQueue()).length, 0);
  } finally {
    sqlite.close();
  }
});
test('in-flight scholarship changes follow a matching carried baseline on approval', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          scholarship_programs: [
            { id: 'travel', name: 'Travel', url: 'https://events.example.net/support/travel' },
          ],
        }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    const now = Date.now() - 26 * 3600000,
      html = (body) => new Response(body, { headers: { 'Content-Type': 'text/html' } });
    await checkScholarshipSources(env, async () => html('first'), now);
    let release, started;
    const gate = new Promise((r) => {
        release = r;
      }),
      ready = new Promise((r) => {
        started = r;
      });
    const delayed = checkScholarshipSources(
      env,
      async () => {
        started();
        await gate;
        return html('changed');
      },
      now + 25 * 3600000,
    );
    await ready;
    try {
      await c.edit(
        v.slug,
        1,
        { description: 'Revised description', source_checked_at: '2025-01-01T10:00+09:00' },
        context(),
      );
      await approve(c, v.slug, 2, context());
    } finally {
      release();
    }
    assert.deepEqual(await delayed, ['possible_change']);
    const [q] = await c.observationQueue();
    assert.equal(q.revision, 2);
    assert.equal(q.pending_change, 1);
  } finally {
    sqlite.close();
  }
});

test('event monitoring re-fetches the latest published revision when approval races with network IO', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({ support: 'unknown', support_url: null, support_deadline: null }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let release,
      started,
      calls = 0;
    const gate = new Promise((r) => {
        release = r;
      }),
      ready = new Promise((r) => {
        started = r;
      });
    const upstream = async () => {
      if (++calls === 1) {
        started();
        await gate;
      }
      return new Response(
        JSON.stringify({
          '@type': 'Event',
          name: 'Changed upstream',
          startDate: '2090-01-20T10:00+09:00',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      );
    };
    const delayed = checkSources(env, upstream, Date.now());
    await ready;
    try {
      await c.edit(
        v.slug,
        1,
        { description: 'Revised description', source_checked_at: '2025-01-01T10:00+09:00' },
        context(),
      );
      await approve(c, v.slug, 2, context());
    } finally {
      release();
    }
    assert.deepEqual(await delayed, ['possible_change']);
    assert.equal(calls, 2);
    const [q] = await c.eventObservationQueue();
    assert.equal(q.revision, 2);
    assert.equal(q.pending_event_change, 1);
    assert.equal((await c.get(v.slug)).event_recheck_required, true);
    assert.equal(
      sqlite.prepare('SELECT count(*) AS n FROM source_checks WHERE revision=1').get().n,
      0,
    );
  } finally {
    sqlite.close();
  }
});

test('initial scholarship observation re-fetches after concurrent publication', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(
        fixture({
          scholarship_programs: [
            { id: 'travel', name: 'Travel', url: 'https://events.example.net/support/travel' },
          ],
        }),
        context(),
      );
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SCHOLARSHIP_CHECK_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let release,
      started,
      calls = 0;
    const gate = new Promise((r) => {
        release = r;
      }),
      ready = new Promise((r) => {
        started = r;
      });
    const upstream = async () => {
      if (++calls === 1) {
        started();
        await gate;
      }
      return new Response('baseline ' + calls, { headers: { 'Content-Type': 'text/html' } });
    };
    const delayed = checkScholarshipSources(env, upstream, Date.now());
    await ready;
    try {
      await c.edit(
        v.slug,
        1,
        { description: 'Revised description', source_checked_at: '2025-01-01T10:00+09:00' },
        context(),
      );
      await approve(c, v.slug, 2, context());
    } finally {
      release();
    }
    assert.deepEqual(await delayed, ['baseline']);
    assert.equal(calls, 2);
    assert.equal(
      sqlite.prepare('SELECT revision FROM scholarship_source_checks').get().revision,
      2,
    );
  } finally {
    sqlite.close();
  }
});

test('confirmation retry never extends review lifetime and conflicts on changed evidence', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context()),
      p = await c.preview(v.slug),
      ctx = context(),
      sources = evidence(p.event);
    const first = await c.confirmReview(v.slug, 1, p.event, ctx, sources);
    const replay = await c.confirmReview(v.slug, 1, p.event, ctx, sources);
    assert.equal(replay.replayed, true);
    assert.equal(replay.expiresAt, first.expiresAt);
    const changed = { ...sources, name: { ...sources.name, checked_at: '2025-01-02T10:00+09:00' } };
    await assert.rejects(c.confirmReview(v.slug, 1, p.event, ctx, changed), InputError);
    assert.equal(
      sqlite.prepare('SELECT count(*) AS n FROM review_confirmation_receipts').get().n,
      1,
    );
    await c.action('approve', v.slug, 1, context());
    assert.equal(
      (await c.confirmReview(v.slug, 1, p.event, ctx, sources)).expiresAt,
      first.expiresAt,
    );
  } finally {
    sqlite.close();
  }
});

test('legacy support hash compares across consecutive approved revisions with the same source', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const env = {
      EVENTS_DB: db,
      SOURCE_FETCH_ENABLED: 'true',
      SOURCE_CRON_ENABLED: 'true',
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    let body = 'original support';
    const upstream = async (url) =>
      new Response(
        url.endsWith('/support')
          ? body
          : JSON.stringify({
              '@type': 'Event',
              name: fixture().name,
              startDate: '2090-01-20T10:00+09:00',
            }),
        {
          headers: { 'Content-Type': url.endsWith('/support') ? 'text/html' : 'application/json' },
        },
      );
    const now = Date.now();
    await checkSources(env, upstream, now);
    await c.edit(
      v.slug,
      1,
      { description: 'Revised description', source_checked_at: '2025-01-01T10:00+09:00' },
      context(),
    );
    await approve(c, v.slug, 2, context());
    body = 'changed support';
    assert.deepEqual(await checkSources(env, upstream, now + 1000), ['possible_change']);
    assert.equal(
      sqlite.prepare('SELECT pending_support_change FROM source_checks WHERE revision=2').get()
        .pending_support_change,
      1,
    );
  } finally {
    sqlite.close();
  }
});

test('feed warns about official information rechecks without inventing a cancellation', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const e = await c.get(v.slug),
      origin = envFor(db).PUBLIC_SITE_URL;
    const warned = { ...e, event_recheck_required: true, scholarship_recheck_required: true };
    const ical = calendar([warned], origin).replace(/\r\n /g, '');
    assert.ok(ical.includes('STATUS:TENTATIVE'));
    assert.ok(ical.includes('イベントの公式情報に再確認が必要です。'));
    assert.ok(ical.includes('学生支援の公式情報に再確認が必要です。'));
    assert.ok(rss([warned], origin).includes('イベントの公式情報に再確認が必要です。'));
    assert.ok(
      calendar([{ ...warned, event_status: 'cancelled' }], origin).includes('STATUS:CANCELLED'),
    );
  } finally {
    sqlite.close();
  }
});
test('opt-in actor retention redacts old confirmation receipts without losing publication evidence', async () => {
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context()),
      p = await c.preview(v.slug),
      ctx = context();
    await c.confirmReview(v.slug, 1, p.event, ctx, evidence(p.event));
    await c.action('approve', v.slug, 1, context());
    assert.equal(await redactOldActors(db, 30, Date.now() + 31 * 86400000), true);
    assert.equal(
      sqlite.prepare('SELECT actor_id FROM review_confirmation_receipts').get().actor_id,
      '[redacted]',
    );
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM revision_reviews').get().n, 0);
    assert.equal((await c.get(v.slug)).name, fixture().name);
    await assert.rejects(c.confirmReview(v.slug, 1, p.event, ctx, evidence(p.event)), InputError);
  } finally {
    sqlite.close();
  }
});

test('community public endpoints exclude approved but never shared events and URL changes', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context()),
      env = envFor(db),
      path = '/events/' + v.slug + '/';
    await approve(c, v.slug, 1, context());
    assert.equal((await detailPage(req(path), env, v.slug)).status, 404);
    assert.equal((await detailApi(req(path), env, v.slug)).status, 404);
    assert.equal((await (await listApi(req('/api/events'), env)).json()).events.length, 0);
    sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(fixture().url, new Date().toISOString());
    assert.equal((await detailPage(req(path), env, v.slug)).status, 404);
    await grantFixture(db, v.slug);
    assert.equal((await detailPage(req(path), env, v.slug)).status, 200);
    assert.equal((await (await listApi(req('/api/events'), env)).json()).events.length, 1);
    await c.edit(
      v.slug,
      1,
      {
        url: 'https://events.example.net/another',
        listing_permission: 'yes',
        source_checked_at: '2025-01-01T10:00+09:00',
      },
      context(),
    );
    await approve(c, v.slug, 2, context());
    assert.equal((await detailPage(req(path), env, v.slug)).status, 404);
    assert.ok(!(await (await feed(req('/events.ics'), env, 'ics')).text()).includes(v.slug));
  } finally {
    sqlite.close();
  }
});

test('community matching uses the published revision canonical URL without tracking parameters', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const c = catalog(db),
      env = envFor(db);
    const original = fixture({
      url: 'https://events.example.net/conference?utm_source=discord&gclid=tracking',
    });
    const v = await c.add(original, context());
    await approve(c, v.slug, 1, context());
    sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run('https://events.example.net/conference', new Date().toISOString());
    assert.equal((await detailApi(req('/api/events/' + v.slug), env, v.slug)).status, 404);
    await grantFixture(db, v.slug);
    assert.equal((await detailApi(req('/api/events/' + v.slug), env, v.slug)).status, 200);
    assert.equal((await (await listApi(req('/api/events'), env)).json()).events.length, 1);
    await c.edit(
      v.slug,
      1,
      {
        url: 'https://events.example.net/other?utm_source=discord',
        listing_permission: 'yes',
        source_checked_at: '2025-01-01T10:00+09:00',
      },
      context(),
    );
    assert.equal((await detailApi(req('/api/events/' + v.slug), env, v.slug)).status, 200);
    await approve(c, v.slug, 2, context());
    assert.equal((await detailApi(req('/api/events/' + v.slug), env, v.slug)).status, 404);
  } finally {
    sqlite.close();
  }
});

import { handleCommunityShare } from '../workers/community-ingress/index.mjs';

import { recordRoleHints, roleHintSuggestions } from '../shared/discovery/role-hints.mjs';
import { ROLE_HINTS } from '../shared/catalog/facets.mjs';
import { pollConnpass } from '../workers/discovery/connpass.mjs';

test('opt-in role hints merge with independently fetched classification only in private review', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    assert.equal(ROLE_HINTS.length, 19);
    const url = 'https://events.example.net/azure-meetup';
    const env = {
      EVENTS_DB: db,
      SHARE_ENABLED: 'true',
      ACK_OPERATOR_ONLY_SHARING: 'true',
      SHARE_ORIGIN: 'https://share.example.net',
      SHARE_GUILD_ID: '123456789012345678',
      SHARE_CHANNEL_IDS: '123456789012345679',
      SHARE_TOKEN: 'x'.repeat(43),
      SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
      SHARE_ROLE_HINTS_ENABLED: 'true',
      ACK_COMMUNITY_ROLE_HINTS: 'true',
    };
    const body = {
      guild_id: env.SHARE_GUILD_ID,
      channel_id: env.SHARE_CHANNEL_IDS,
      url,
      hints: ['region:kansai', 'topic:infrastructure', 'category:conference', 'support:yes'],
    };
    const post = (patch = {}, settings = env) =>
      handleCommunityShare(
        new Request(env.SHARE_ORIGIN + '/share', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.SHARE_TOKEN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...body, ...patch }),
        }),
        settings,
      );
    assert.equal((await post({}, { ...env, ACK_OPERATOR_ONLY_SHARING: 'false' })).status, 404);
    assert.equal((await post({}, { ...env, SHARE_ROLE_HINTS_ENABLED: 'false' })).status, 403);
    assert.equal((await post({}, { ...env, ACK_COMMUNITY_ROLE_HINTS: 'false' })).status, 403);
    assert.equal((await post({ hints: ['role:123456789012345678'] })).status, 422);
    assert.equal((await post({ hints: ['topic:unknown'] })).status, 422);
    assert.equal((await post({ message: 'PRIVATE', role_id: '123456789012345678' })).status, 403);
    assert.equal((await post({ url: 'https://unsafe.example.net/event' })).status, 422);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_role_hints').get().n, 0);
    assert.deepEqual(await (await post({ url: url + '?utm_source=discord' })).json(), {
      accepted: true,
      duplicate: false,
    });
    assert.deepEqual(
      await (await post({ hints: [...body.hints, 'topic:infrastructure'] })).json(),
      { accepted: true, duplicate: true },
    );
    assert.deepEqual(
      sqlite
        .prepare('SELECT hint FROM community_role_hints ORDER BY hint')
        .all()
        .map((x) => x.hint),
      [...body.hints].sort(),
    );
    assert.deepEqual(
      sqlite
        .prepare('PRAGMA table_info(community_role_hints)')
        .all()
        .map((x) => x.name),
      ['canonical_url', 'hint', 'observed_at', 'expires_at'],
    );

    const service = discovery(db, { policy: env.SOURCE_RULES, enabled: true });
    const outcome = await processOne(service, {
      policy: env.SOURCE_RULES,
      request: async (requestUrl) => {
        assert.equal(requestUrl, url);
        return Response.json({
          '@type': 'Event',
          name: 'Azure Meetup',
          description: 'Kubernetes and security discussion',
          startDate: '2090-01-20T10:00+09:00',
        });
      },
    });
    assert.equal(outcome.status, 'review');
    const [review] = await service.review(),
      [suggestion] = review.classification_suggestions;
    assert.deepEqual(suggestion.officialCategories, ['meetup']);
    assert.deepEqual(suggestion.candidateCategories, ['conference', 'meetup']);
    assert.deepEqual(suggestion.officialTags, ['azure', 'cloud', 'kubernetes', 'security']);
    assert.ok(suggestion.candidateTopics.includes('infrastructure'));
    assert.ok(suggestion.candidateTopics.includes('security')); // no security role was mentioned
    assert.equal(suggestion.categoryConflict, true);
    assert.equal(suggestion.requiresReview, true);
    assert.ok(suggestion.roleHints.some((h) => h.hint === 'support:yes'));
    assert.equal(JSON.parse(review.result_json).candidates[0].fields.support, undefined);
    assert.equal(JSON.parse(review.result_json).candidates[0].fields.address_region, undefined);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
    assert.equal(
      roleHintSuggestions(JSON.parse(review.result_json).candidates[0], body.hints, {
        ambiguous: true,
      }).roleHints.length,
      0,
    );

    // Only reviewer-confirmed fields reach a revision, even if a role claims otherwise.
    const event = fixture({
      url,
      name: 'Azure Meetup',
      category: 'meetup',
      tags: ['azure', 'security'],
      support: 'no',
      support_url: null,
      support_deadline: null,
      address_region: '大阪府',
    });
    const promoted = await service.promote(review.id, review.version, event, context());
    const c = catalog(db, { communityOnly: true });
    assert.equal((await c.list()).length, 0);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_role_hints').get().n, 0);
    await approve(catalog(db), promoted.slug, 1, context());
    assert.equal((await c.list()).length, 0);
    await grantFixture(db, promoted.slug);
    const [published] = await c.list();
    assert.equal(published.support, 'no');
    assert.equal(published.category, 'meetup');
    assert.deepEqual(published.tags, ['azure', 'security']);
    assert.doesNotMatch(
      JSON.stringify(published),
      /discord-role-mention|roleHints|categoryConflict|region:kansai/,
    );
    assert.equal((await post({ hints: ['topic:mobile'] })).status, 200);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_role_hints').get().n, 0);
    assert.deepEqual((await c.get(promoted.slug)).tags, ['azure', 'security']);

    const pending = url + '-pending';
    assert.equal((await post({ url: pending })).status, 200);
    const at = Date.now();
    await recordRoleHints(db, pending, ['topic:mobile'], at - 8 * 86400000);
    // Explicit observation of an expired hint can renew it, a simple replay cannot boost it.
    assert.equal(
      sqlite
        .prepare('SELECT count(*) AS n FROM community_role_hints WHERE canonical_url=?')
        .get(pending).n,
      5,
    );
    await service.purgeExpired();
    assert.equal(
      sqlite
        .prepare('SELECT count(*) AS n FROM community_role_hints WHERE canonical_url=?')
        .get(pending).n,
      4,
    );
    sqlite.prepare('DELETE FROM community_shared_urls WHERE canonical_url=?').run(pending);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_role_hints').get().n, 0);
  } finally {
    sqlite.close();
  }
});

test('Connpass shared URL hints use scheduled API review, not generic fetch or unapproved discovery', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const url = 'https://connpass.com/event/123/';
    const legacy = 'https://connpass.com/event/456/';
    const env = {
      EVENTS_DB: db,
      SHARE_ENABLED: 'true',
      ACK_OPERATOR_ONLY_SHARING: 'true',
      SHARE_ORIGIN: 'https://share.example.net',
      SHARE_GUILD_ID: '123456789012345678',
      SHARE_CHANNEL_IDS: '123456789012345679',
      SHARE_TOKEN: 'x'.repeat(43),
      SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: JSON.stringify([{ origin: 'https://connpass.com', pathPrefix: '/event' }]),
      SHARE_ROLE_HINTS_ENABLED: 'true',
      ACK_COMMUNITY_ROLE_HINTS: 'true',
      CONNPASS_API_ENABLED: 'true',
      CONNPASS_API_KEY: 'fixture-only',
    };
    const body = {
      guild_id: env.SHARE_GUILD_ID,
      channel_id: env.SHARE_CHANNEL_IDS,
      url: url.slice(0, -1),
      hints: ['topic:infrastructure', 'region:kansai'],
    };
    const post = (patch = {}) =>
      handleCommunityShare(
        new Request(env.SHARE_ORIGIN + '/share', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.SHARE_TOKEN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...body, ...patch }),
        }),
        env,
      );
    assert.equal((await post({ url: 'https://connpass.com/event/not-an-id' })).status, 422);
    assert.equal((await post()).status, 200);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_candidates').get().n, 0);
    assert.equal(
      sqlite.prepare('SELECT canonical_url FROM community_shared_urls').get().canonical_url,
      url,
    );
    const service = discovery(db, { policy: env.SOURCE_RULES, enabled: true });
    // Recover a legacy, untouched pending candidate by exact official URL.
    await service.enqueue(legacy);
    assert.equal((await post({ url: legacy })).status, 200);
    const pending = sqlite
      .prepare('SELECT id FROM discovery_candidates WHERE canonical_url=?')
      .get(legacy);
    let requests = 0;
    const response = await pollConnpass(service, env, {
      request: async (requestUrl) => {
        requests++;
        const target = new URL(requestUrl);
        assert.equal(target.origin, 'https://connpass.com');
        assert.equal(target.pathname, '/api/v2/events/');
        assert.deepEqual(target.searchParams.get('event_id').split(',').sort(), ['123', '456']);
        return Response.json({
          events: [
            {
              url,
              title: 'Azure Meetup',
              started_at: '2090-01-20T10:00+09:00',
              catch: 'Kubernetes',
            },
            {
              url: legacy,
              title: 'Go 勉強会',
              started_at: '2090-01-22T10:00+09:00',
              catch: 'バックエンド',
            },
          ],
          results_available: 2,
        });
      },
    });
    assert.equal(response.status, 'imported');
    assert.equal(response.imported, 2);
    assert.equal(requests, 1);
    const rows = await service.review();
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.canonical_url === legacy).id, pending.id);
    assert.equal(
      JSON.parse(rows.find((r) => r.canonical_url === legacy).items_json)[0].state,
      'REVIEW',
    );
    assert.equal(
      rows.find((r) => r.canonical_url === url).classification_suggestions[0].roleHints.length,
      2,
    );
    assert.deepEqual(await service.sharedConnpassEventIds(), []);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
  } finally {
    sqlite.close();
  }
});

test('Discord ingress accepts only opt-in guild/channel and official source, deduplicates, and never auto-publishes', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const env = {
      EVENTS_DB: db,
      SHARE_ENABLED: 'true',
      ACK_OPERATOR_ONLY_SHARING: 'true',
      SHARE_ORIGIN: 'https://share.example.net',
      SHARE_GUILD_ID: '123456789012345678',
      SHARE_CHANNEL_IDS: '123456789012345679',
      SHARE_TOKEN: 'x'.repeat(43),
      SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    const body = {
      guild_id: env.SHARE_GUILD_ID,
      channel_id: env.SHARE_CHANNEL_IDS,
      url: fixture().url,
    };
    const post = (data = body, auth = env.SHARE_TOKEN, settings = env) =>
      handleCommunityShare(
        new Request(env.SHARE_ORIGIN + '/share', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }),
        settings,
      );
    assert.equal((await post(body, 'y'.repeat(43))).status, 401);
    assert.equal((await post({ ...body, channel_id: '123456789012345680' })).status, 403);
    assert.equal((await post({ ...body, message: 'private' })).status, 403);
    assert.equal((await post({ ...body, url: 'https://evil.example.net/event' })).status, 422);
    assert.equal(
      (await post(body, env.SHARE_TOKEN, { ...env, SHARE_ENABLED: 'false' })).status,
      404,
    );
    assert.deepEqual(await (await post()).json(), { accepted: true, duplicate: false });
    assert.deepEqual(await (await post()).json(), { accepted: true, duplicate: true });
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_shared_urls').get().n, 1);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM discovery_candidates').get().n, 1);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
    await grantFixture(db, v.slug);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 1);
  } finally {
    sqlite.close();
  }
});

test('shared URL retries recover failed or expired discovery without resetting review or rejection', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const env = {
      EVENTS_DB: db,
      SHARE_ENABLED: 'true',
      ACK_OPERATOR_ONLY_SHARING: 'true',
      SHARE_ORIGIN: 'https://share.example.net',
      SHARE_GUILD_ID: '123456789012345678',
      SHARE_CHANNEL_IDS: '123456789012345679',
      SHARE_TOKEN: 'x'.repeat(43),
      SHARE_RATE_LIMIT: { limit: async () => ({ success: true }) },
      SOURCE_RULES: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/' }]),
    };
    const payload = {
      guild_id: env.SHARE_GUILD_ID,
      channel_id: env.SHARE_CHANNEL_IDS,
      url: fixture().url,
    };
    const post = () =>
      handleCommunityShare(
        new Request(env.SHARE_ORIGIN + '/share', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.SHARE_TOKEN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }),
        env,
      );
    const row = () =>
      sqlite
        .prepare('SELECT id,state,version FROM discovery_candidates WHERE canonical_url=?')
        .get(payload.url);
    assert.equal((await post()).status, 200);
    const id = row().id;
    sqlite.prepare("UPDATE discovery_candidates SET state='FAILED' WHERE id=?").run(id);
    const waiting = await post();
    assert.equal(waiting.status, 503);
    assert.deepEqual(await waiting.json(), { error: 'retry later' });
    assert.equal(row().state, 'FAILED');
    assert.equal(row().version, 1);
    sqlite
      .prepare("UPDATE discovery_candidates SET state='FAILED',updated_at=? WHERE id=?")
      .run('2000-01-01T00:00:00.000Z', id);
    assert.deepEqual(await (await post()).json(), { accepted: true, duplicate: true });
    assert.equal(row().state, 'DETECTED');
    assert.equal(row().version, 2);
    assert.equal(row().id, id);
    sqlite
      .prepare("UPDATE discovery_candidates SET state='REJECTED',updated_at=? WHERE id=?")
      .run('2000-01-01T00:00:00.000Z', id);
    assert.equal((await post()).status, 200);
    assert.equal(row().state, 'REJECTED');
    assert.equal(row().version, 2);
    assert.equal(
      await discovery(db, { policy: env.SOURCE_RULES, enabled: true }).refresh(id, 2, {
        failedOnly: true,
      }),
      false,
    );
    assert.equal(row().state, 'REJECTED');
    sqlite.prepare("UPDATE discovery_candidates SET state='REVIEW' WHERE id=?").run(id);
    assert.equal((await post()).status, 200);
    assert.equal(row().state, 'REVIEW');
    assert.equal(row().version, 2);
    sqlite
      .prepare("UPDATE discovery_candidates SET state='FAILED',expires_at=? WHERE id=?")
      .run('2000-01-01T00:00:00.000Z', id);
    assert.equal((await post()).status, 200);
    assert.equal(row().state, 'DETECTED');
    assert.notEqual(row().id, id);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM community_shared_urls').get().n, 1);
    assert.equal((await catalog(db, { communityOnly: true }).list()).length, 0);
  } finally {
    sqlite.close();
  }
});

import { handleSite } from '../workers/site/index.mjs';
test('signed member catalog reads only the live public Site projection, independent of editor access', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  const { signed, publicKey } = await testDiscordSigner();
  const guild = '423456789012345678',
    app = '323456789012345678',
    role = '623456789012345678';
  const member = {
    type: 2,
    application_id: app,
    guild_id: guild,
    id: '723456789012345678',
    context: 0,
    member: { user: { id: actor }, roles: [role] },
    data: { name: 'events', type: 1 },
    token: 'test-token',
  };
  const site = envFor(db),
    env = {
      DISCORD_PUBLIC_KEY: publicKey,
      DISCORD_GUILD_ID: guild,
      DISCORD_APPLICATION_ID: app,
      PUBLIC_SITE_URL: site.PUBLIC_SITE_URL,
      MEMBER_CATALOG_ENABLED: 'true',
      MEMBER_CATALOG_ROLE_FILTERS: JSON.stringify({ [role]: 'tag:go' }),
      PUBLISHER_ENABLED: 'false', // no D1 binding or moderator permissions on the reader
    };
  async function interact(i, config = env, siteEnv = site) {
    let result = null;
    const waits = [],
      reads = [];
    const ack = await handle(
      await signed(i),
      config,
      {
        waitUntil(p) {
          waits.push(p);
        },
      },
      async (url, init) => {
        const target = new URL(url);
        if (target.origin === new URL(site.PUBLIC_SITE_URL).origin) {
          assert.equal(target.pathname, '/api/events');
          assert.equal(init.redirect, 'error');
          assert.deepEqual(init.headers, { Accept: 'application/json' });
          assert.equal(target.search.includes(role), false);
          reads.push(target);
          return handleSite(new Request(url, init), siteEnv);
        }
        assert.equal(
          target.href,
          'https://discord.com/api/v10/webhooks/' + app + '/test-token/messages/@original',
        );
        assert.equal(init.method, 'PATCH');
        result = JSON.parse(init.body);
        return new Response(null, { status: 204 });
      },
    );
    await Promise.all(waits);
    return { ack: await ack.json(), result, reads };
  }
  try {
    const c = catalog(db);
    for (const [title, published, shared] of [
      ['visible', true, true],
      ['draft', false, true],
      ['not-shared', true, false],
      ['withdrawn', true, true],
    ]) {
      const url = 'https://events.example.net/' + title;
      const v = await c.add(fixture({ name: title, url, tags: ['go'] }), context());
      if (published) await approve(c, v.slug, 1, context());
      if (shared)
        sqlite
          .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
          .run(url, new Date().toISOString());
      if (published && shared) await grantFixture(db, v.slug);
      if (title === 'withdrawn') await c.action('unpublish', v.slug, 1, context());
    }
    const slash = await interact(member);
    assert.deepEqual(slash.ack, { type: 5, data: { flags: 64 } });
    assert.deepEqual(slash.result.allowed_mentions, { parse: [] });
    const [field] = slash.result.embeds[0].fields;
    assert.equal(slash.result.embeds[0].fields.length, 1);
    assert.match(field.value, /\[visible\]/);
    assert.ok(field.value.includes('出典：[公式ページ](<https://events.example.net/visible>)'));
    assert.ok(slash.result.embeds[0].description.includes(EDITORIAL_NOTE));
    assert.match(field.name, /学生支援あり/);
    assert.equal(slash.reads.length, 1);
    const comps = slash.result.components.flatMap((r) => r.components);
    const select = comps.find((c) => c.placeholder?.includes('ロール'));
    assert.deepEqual(select.options, [{ label: 'Go', value: 'tag:go' }]);
    const click = {
      ...member,
      type: 3,
      message: { flags: 64 },
      data: { component_type: 3, custom_id: select.custom_id, values: ['tag:go'] },
    };
    const filtered = await interact(click);
    assert.deepEqual(filtered.ack, { type: 6 });
    assert.equal(filtered.reads[0].searchParams.get('tag'), 'go');
    assert.match(filtered.result.embeds[0].fields[0].value, /visible/);
    assert.equal(
      (await interact({ ...member, member: { user: { id: actor }, roles: [] } })).result.embeds[0]
        .fields.length,
      1,
    );
    for (const denied of [
      { ...member, guild_id: '523456789012345678' },
      { ...member, context: 1, guild_id: undefined },
      { ...member, member: undefined },
      { ...click, message: { flags: 0 } },
      { ...click, member: { user: { id: actor }, roles: [] } },
      { ...member, data: { name: 'event', type: 1, options: [{ name: 'approve', type: 1 }] } },
    ]) {
      const outcome = await interact(denied);
      assert.equal(outcome.ack.type, 4);
      assert.equal(outcome.result, null);
      assert.equal(outcome.reads.length, 0);
    }
    assert.equal(
      (await interact(member, { ...env, MEMBER_CATALOG_ENABLED: 'false' })).reads.length,
      0,
    );
    // An explicitly configured pilot narrows /events to one different
    // guild/channel/owner without changing the existing operator scope.
    const pilotGuild = '523456789012345678',
      pilotChannel = '823456789012345678',
      operatorChannel = '923456789012345678';
    const pilotEnv = {
      ...env,
      MEMBER_CATALOG_PILOT_GUILD_ID: pilotGuild,
      MEMBER_CATALOG_PILOT_CHANNEL_ID: pilotChannel,
      MEMBER_CATALOG_PILOT_OWNER_ID: actor,
    };
    const pilotMember = { ...member, guild_id: pilotGuild, channel_id: pilotChannel };
    const pilot = await interact(pilotMember, pilotEnv);
    assert.deepEqual(pilot.ack, { type: 5, data: { flags: 64 } });
    assert.equal(pilot.reads.length, 1);
    assert.match(pilot.result.embeds[0].fields[0].value, /visible/);
    assert.equal(
      (
        await interact(
          { ...pilotMember, channel_id: undefined, channel: { id: pilotChannel } },
          pilotEnv,
        )
      ).reads.length,
      1,
    );
    const pilotClick = { ...click, guild_id: pilotGuild, channel_id: pilotChannel };
    assert.deepEqual((await interact(pilotClick, pilotEnv)).ack, { type: 6 });
    for (const [denied, config] of [
      [member, pilotEnv],
      [{ ...pilotMember, channel_id: operatorChannel }, pilotEnv],
      [{ ...pilotMember, channel_id: undefined }, pilotEnv],
      [{ ...pilotMember, channel: { id: operatorChannel } }, pilotEnv],
      [{ ...pilotMember, context: undefined }, pilotEnv],
      [{ ...pilotMember, context: 1 }, pilotEnv],
      [{ ...pilotMember, member: { user: { id: '123456789012345679' }, roles: [role] } }, pilotEnv],
      [{ ...pilotClick, message: { flags: 0 } }, pilotEnv],
      [pilotMember, { ...pilotEnv, MEMBER_CATALOG_ENABLED: 'false' }],
      [pilotMember, { ...pilotEnv, MEMBER_CATALOG_PILOT_GUILD_ID: pilotGuild + ',' + guild }],
      [pilotMember, { ...pilotEnv, MEMBER_CATALOG_PILOT_CHANNEL_ID: '*' }],
      [pilotMember, { ...pilotEnv, MEMBER_CATALOG_PILOT_OWNER_ID: '' }],
      [member, { ...env, MEMBER_CATALOG_PILOT_GUILD_ID: pilotGuild }],
      [member, { ...env, MEMBER_CATALOG_PILOT_GUILD_ID: null }],
      [member, { ...env, MEMBER_CATALOG_PILOT_CHANNEL_ID: ' ' }],
    ]) {
      const outcome = await interact(denied, config);
      assert.equal(outcome.ack.type, 4);
      assert.equal(outcome.ack.data.flags, 64);
      assert.equal(outcome.result, null);
      assert.equal(outcome.reads.length, 0);
    }
    assert.equal(
      (
        await interact(member, {
          ...env,
          MEMBER_CATALOG_PILOT_GUILD_ID: '',
          MEMBER_CATALOG_PILOT_CHANNEL_ID: '',
          MEMBER_CATALOG_PILOT_OWNER_ID: '',
        })
      ).reads.length,
      1,
    );
    const operatorEnv = {
      ...pilotEnv,
      PUBLISHER_ENABLED: 'true',
      PUBLISHER_CHANNEL_IDS: operatorChannel,
      PUBLISHER_ROLE_IDS: role,
      EVENTS_DB: db,
    };
    const operator = {
      ...member,
      channel_id: operatorChannel,
      data: { name: 'event', type: 1, options: [{ name: 'stats', type: 1 }] },
    };
    assert.equal(authorized(operator, operatorEnv), true);
    assert.equal(authorized(pilotMember, operatorEnv), false);
    const wrongOperator = await interact(
      { ...operator, guild_id: pilotGuild, channel_id: pilotChannel },
      operatorEnv,
    );
    assert.equal(wrongOperator.ack.type, 4);
    assert.equal(wrongOperator.result, null);
    assert.equal(wrongOperator.reads.length, 0);
    const oldOperator = await interact(operator, operatorEnv);
    assert.deepEqual(oldOperator.ack, { type: 5, data: { flags: 64 } });
    assert.match(oldOperator.result.content, /登録:/);
    assert.equal(oldOperator.reads.length, 0);
    assert.match(
      (await interact(member, env, { ...site, CATALOG_ENABLED: 'false' })).result.content,
      /取得できません/,
    );
    const firstVisible = (await c.list()).find((event) => event.name === 'visible');
    await c.action('unpublish', firstVisible.slug, 1, context());

    // Drill the actual signed member interactions through the same Site API and in-memory D1 adapter.
    const day = (delta) =>
      new Date(Date.now() + delta * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const seed = async (key, name, delta, options = {}) => {
      const url = 'https://events.example.net/demo-' + key;
      const event = await c.add(
        fixture({
          name,
          url,
          start: day(delta),
          end: day(delta + 0.25),
          deadline: day(delta - 1),
          source_checked_at: day(-0.01),
          support_deadline: day(delta - 2),
          tags: ['go'],
          ...options,
        }),
        context(),
      );
      await approve(c, event.slug, 1, context());
      sqlite
        .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
        .run(url, new Date().toISOString());
      await grantFixture(db, event.slug);
    };
    const noSupport = { support: 'no', support_url: null, support_deadline: null };
    const program = (id, deadline) => ({
      id,
      name: '架空支援 ' + id,
      url: 'https://events.example.net/support-' + id,
      deadline,
    });
    await seed('go', '大阪Goカンファレンス（架空）', 6);
    await seed('closed', '学生クラウドハッカソン（架空）', 7, {
      category: 'hackathon',
      tags: ['cloud'],
      deadline: day(-1),
      support_deadline: day(5),
    });
    await seed('ts', 'TypeScript勉強会（架空）', 9, {
      category: 'meetup',
      tags: ['typescript'],
      ...noSupport,
      deadline: null,
      registration: 'unknown',
    });
    await seed('lt', 'GoバックエンドLT（架空）', 11, { category: 'meetup', ...noSupport });
    await seed('web', '関西Webアーキ勉強会（架空）', 12, {
      category: 'meetup',
      tags: ['web'],
      deadline: day(-1),
      support_deadline: day(-2),
    });
    await seed('students', '学生Goカンファレンス（架空）', 14, {
      scholarship_programs: [program('past', day(-1)), program('future', day(2))],
    });
    await seed('unknown', '支援期限一部未確認の会（架空）', 16, {
      scholarship_programs: [program('past', day(-1)), program('unknown', null)],
    });
    await seed('ended', '開催終了アーキテクチャLT（架空）', -6, {
      category: 'meetup',
      ...noSupport,
    });
    await seed('unverified', '終了時刻未確認LT（架空）', -4, {
      category: 'meetup',
      end: null,
      ...noSupport,
    });
    await seed('cancelled', '中止カンファレンス（架空）', 20, {
      event_status: 'cancelled',
      ...noSupport,
    });

    const components = (outcome) => outcome.result.components.flatMap((row) => row.components);
    const choose = (outcome, placeholder) =>
      components(outcome).find((item) => item.placeholder === placeholder);
    const press = (outcome, label) => components(outcome).find((item) => item.label === label);
    async function component(item, choice) {
      assert.ok(item);
      return interact({
        ...member,
        type: 3,
        message: { flags: 64 },
        data: {
          component_type: item.type,
          custom_id: item.custom_id,
          ...(choice ? { values: [choice] } : {}),
        },
      });
    }
    const asText = (o) => o.result.embeds[0].fields.map((f) => f.name + ' ' + f.value).join('\n');
    const demo = await interact(member);
    assert.equal(demo.result.embeds[0].fields.length, 5);
    assert.equal(demo.result.components.length, 5);
    assert.match(asText(demo), /学生クラウドハッカソン.*\n一般募集期限：.*（経過）.*募集終了/);
    assert.match(asText(demo), /TypeScript勉強会.*\n一般募集期限未確認 \/ 募集状況未確認/);
    const next = await component(press(demo, '次へ'));
    assert.equal(next.ack.type, 6);
    assert.match(asText(next), /学生Goカンファレンス/);
    assert.doesNotMatch(asText(next), /大阪Goカンファレンス/);

    const conferences = await component(choose(demo, 'カテゴリを選ぶ'), 'conference');
    assert.doesNotMatch(asText(conferences), /ハッカソン|TypeScript勉強会/);
    const interest = await component(choose(conferences, '自分の興味ロールから選択'), 'tag:go');
    const supported = await component(press(interest, '学生支援あり'));
    const actionable = await component(press(supported, '支援期限前'));
    assert.match(asText(actionable), /学生Goカンファレンス/);
    assert.doesNotMatch(asText(actionable), /支援期限一部未確認/);
    assert.equal(actionable.reads[0].searchParams.get('category'), 'conference');
    assert.equal(actionable.reads[0].searchParams.get('tag'), 'go');
    const supportPassed = await component(
      press(await component(press(demo, '学生支援あり')), '支援期限前'),
    );
    const allPassed = await component(press(supportPassed, '支援期限経過'));
    assert.match(asText(allPassed), /関西Webアーキ勉強会/);
    assert.doesNotMatch(asText(allPassed), /支援期限一部未確認|学生Goカンファレンス/);

    const closed = await component(choose(demo, '一般募集期限を選択'), 'passed');
    assert.match(asText(closed), /学生クラウドハッカソン/);
    assert.doesNotMatch(asText(closed), /開催終了アーキテクチャLT/);
    const ended = await component(choose(demo, '開催期間を選択'), 'completed');
    assert.match(asText(ended), /開催終了アーキテクチャLT/);
    assert.doesNotMatch(asText(ended), /終了時刻未確認|中止カンファレンス|学生クラウドハッカソン/);
    const past = await component(choose(demo, '開催期間を選択'), 'past');
    assert.match(asText(past), /終了時刻未確認/);
    assert.match(asText(past), /中止カンファレンス/);
    const unknown = await component(choose(demo, '一般募集期限を選択'), 'unknown');
    assert.match(asText(unknown), /TypeScript勉強会/);
    assert.doesNotMatch(asText(unknown), /学生クラウドハッカソン/);

    const web = await handleSite(new Request(press(closed, 'Webで一覧を見る').url), site);
    assert.equal(web.status, 200);
    assert.match(await web.text(), /学生クラウドハッカソン/);

    // The same signed slash conditions reach the same canonical event IDs as Web.
    await seed('facet-azure', '関西Azure勉強会（架空）', 18, {
      category: 'meetup',
      tags: ['azure'],
      address_region: '大阪府',
      support_deadline: null,
      registration: 'unknown',
      source_checked_at: day(-20),
    });
    await seed('facet-other', '関東インフラ勉強会（架空）', 19, {
      category: 'meetup',
      tags: ['cloud'],
      address_region: '東京都',
      location: '東京都',
    });
    await seed('facet-frontend', '関西フロントエンドLT（架空）', 20, {
      category: 'meetup',
      tags: ['frontend'],
    });
    const facetSlash = {
      ...member,
      data: {
        name: 'events',
        type: 1,
        options: [
          { name: 'category', type: 3, value: 'meetup' },
          { name: 'region', type: 3, value: 'kansai' },
          { name: 'topic', type: 3, value: 'infrastructure' },
        ],
      },
    };
    const combined = await interact(facetSlash);
    assert.deepEqual(combined.ack, { type: 5, data: { flags: 64 } });
    assert.match(asText(combined), /関西Azure勉強会/);
    assert.match(asText(combined), /学生支援：期限・状況未確認/);
    assert.match(asText(combined), /再確認推奨/);
    assert.doesNotMatch(asText(combined), /関東インフラ勉強会|関西フロントエンドLT/);
    const listResponse = await handleSite(new Request(combined.reads[0].href), site);
    const data = await listResponse.json();
    const ids = (outcome) =>
      outcome.result.embeds[0].fields.map(
        (f) => f.value.match(/\/events\/(event-[a-f0-9-]+)\//)?.[1],
      );
    assert.deepEqual(
      ids(combined),
      data.events.map((e) => e.slug),
    );
    const link = press(combined, 'Webで一覧を見る').url;
    const html = await (await handleSite(new Request(link), site)).text();
    assert.ok(data.events.every((e) => html.includes('/events/' + e.slug + '/')));
    assert.doesNotMatch(html, /関東インフラ勉強会|関西フロントエンドLT/);
    const confirmed = data.events.find((e) => e.name.includes('関西Azure'));
    await c.action('unpublish', confirmed.slug, 1, context());
    const after = await interact(facetSlash);
    assert.ok(!ids(after).includes(confirmed.slug));
    assert.doesNotMatch(
      await (await handleSite(new Request(link), site)).text(),
      /関西Azure勉強会/,
    );
    const conflict = await interact({
      ...facetSlash,
      data: {
        ...facetSlash.data,
        options: [...facetSlash.data.options, { name: 'format', type: 3, value: 'online' }],
      },
    });
    assert.equal(conflict.ack.type, 4);
    assert.equal(conflict.reads.length, 0);
  } finally {
    sqlite.close();
  }
});
test('Workers site routes use shared-only catalog, safe static fallback and HEAD', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await approve(c, v.slug, 1, context());
    const env = {
      ...envFor(db),
      ASSETS: { fetch: async (request) => new Response('static ' + new URL(request.url).pathname) },
    };
    assert.equal(await (await handleSite(req('/'), env)).text(), 'static /');
    assert.equal((await handleSite(req('/events/' + v.slug + '/'), env)).status, 404);
    sqlite
      .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
      .run(fixture().url, new Date().toISOString());
    assert.equal((await handleSite(req('/events/' + v.slug + '/'), env)).status, 404);
    await grantFixture(db, v.slug);
    assert.equal((await handleSite(req('/events/' + v.slug + '/'), env)).status, 200);
    assert.equal((await (await handleSite(req('/api/events'), env)).json()).events.length, 1);
    const head = await handleSite(
      new Request('https://community.example.net/api/events', { method: 'HEAD' }),
      env,
    );
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal(
      (
        await handleSite(
          new Request('https://community.example.net/api/events', { method: 'POST' }),
          env,
        )
      ).status,
      405,
    );
    assert.equal(
      await (await handleSite(req('/sitemap.xml'), { ...env, CATALOG_ENABLED: 'false' })).text(),
      'static /sitemap.xml',
    );
  } finally {
    sqlite.close();
  }
});

test('relative month intent uses the shared public search dates and excludes drafts', async () => {
  const { interpret, intentQuery } = await import('../shared/search/intent.mjs');
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    for (const [name, start, publish] of [
      ['before', '2089-12-31T23:59+09:00', true],
      ['first', '2090-01-01T00:00+09:00', true],
      ['last', '2090-01-31T23:59+09:00', true],
      ['after', '2090-02-01T00:00+09:00', true],
      ['draft', '2090-01-15T10:00+09:00', false],
    ]) {
      const v = await c.add(
        fixture({ name, url: 'https://events.example.net/' + name, start, end: null }),
        context(),
      );
      if (publish) {
        await approve(c, v.slug, 1, context());
        await grantFixture(db, v.slug);
      }
    }
    const intent = interpret('来月のイベント', Date.parse('2089-12-10T03:00:00Z'));
    assert.equal(intent.status, 'ready');
    const response = await listApi(req('/api/events?' + intentQuery(intent.args)), envFor(db));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(
      body.events.map((e) => e.name),
      ['first', 'last'],
    );
  } finally {
    sqlite.close();
  }
});

test('lodging support filters the same approved program across search, API, UI and MCP', async () => {
  const { executeTool } = await import('../shared/mcp/server.mjs');
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      travel = {
        id: 'travel',
        name: 'Travel',
        url: 'https://events.example.net/support/travel',
        travel_support: 'yes',
        lodging_support: 'no',
        deadline: '2089-12-20T23:59+09:00',
      },
      lodging = {
        id: 'stay',
        name: 'Stay',
        url: 'https://events.example.net/support/stay',
        travel_support: 'no',
        lodging_support: 'yes',
        deadline: '2089-12-20T23:59+09:00',
      };
    const split = await c.add(
      fixture({ name: 'Split', scholarship_programs: [travel, lodging] }),
      context(),
    );
    await approve(c, split.slug, 1, context());
    await grantFixture(db, split.slug);
    assert.equal((await c.list({ lodgingSupport: true })).length, 1);
    assert.equal((await c.list({ travelSupport: true, lodgingSupport: true })).length, 0);
    assert.equal((await c.list({ lodgingSupport: true, support: 'deadline_future' })).length, 1);
    await c.edit(
      split.slug,
      1,
      fixture({ name: 'Split', scholarship_programs: [{ ...lodging, travel_support: 'yes' }] }),
      context(),
    );
    assert.equal((await c.list({ travelSupport: true, lodgingSupport: true })).length, 0);
    await approve(c, split.slug, 2, context());
    await grantFixture(db, split.slug);
    assert.equal(
      (await c.list({ travelSupport: true, lodgingSupport: true, support: 'deadline_future' }))
        .length,
      1,
    );
    const api = await listApi(req('/api/events?country=JP&lodgingSupport=true'), envFor(db));
    assert.equal(api.status, 200);
    assert.equal((await api.json()).events.length, 1);
    const detail = await detailPage(req('/events/' + split.slug + '/'), envFor(db), split.slug);
    assert.match(await detail.text(), /宿泊費支援：あり/);
    const page = await listPage(req('/events/?lodgingSupport=true'), envFor(db));
    const html = await page.text();
    assert.match(html, /name="lodgingSupport" value="true" checked/);
    assert.match(html, /宿泊費支援あり/);
    assert.equal((await listApi(req('/api/events?lodgingSupport=false'), envFor(db))).status, 400);
    const eventResult = await executeTool(
      'search_events',
      { lodgingSupport: true, travelSupport: true },
      db,
      'https://community.example.net',
    );
    assert.equal(eventResult.structuredContent.events.length, 1);
    assert.deepEqual(eventResult.structuredContent.events[0].matching_scholarship_ids, ['stay']);
    const result = await executeTool(
      'search_scholarships',
      { lodgingSupport: true, travelSupport: true },
      db,
      'https://community.example.net',
    );
    assert.equal(result.structuredContent.events.length, 1);
    assert.deepEqual(result.structuredContent.events[0].matching_scholarship_ids, ['stay']);
    await c.emergencyUnpublish(split.slug, context());
    assert.equal((await c.list({ lodgingSupport: true })).length, 0);
  } finally {
    sqlite.close();
  }
});

// Exercise the official SDK's HTTP transport and Skills verifier against the
// actual handler using an in-memory database. No network or real records.
test('official MCP client interoperates with catalog and verifies all Skills', async () => {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const { SkillsClient } = await import('@modelcontextprotocol/client/ext/skills');
  const { db, sqlite } = database();
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    ...envFor(db),
    MCP_ENABLED: 'true',
    MCP_ACCESS_MODE: 'anonymous',
    MCP_RELEASE_APPROVED: 'true',
    MCP_SKILLS_ENABLED: 'true',
    MCP_SKILLS_LICENSE_APPROVED: 'true',
    MCP_DAILY_TOOL_LIMIT: '100',
    MCP_BUDGET: {
      idFromName: () => 1,
      get: () => ({ fetch: async () => new Response(null, { status: 204 }) }),
    },
    MCP_PUBLIC_ORIGIN: 'https://mcp.example.net',
    MCP_RATE_LIMIT: limiter,
    MCP_CLIENT_LIMIT: limiter,
  };
  const transport = new StreamableHTTPClientTransport(new URL('https://mcp.example.net/mcp'), {
    fetch: (input, init) => handleMcp(new Request(input, init), env),
  });
  const client = new Client({ name: 'event-community-interop-test', version: '1.0.0' });
  try {
    const c = catalog(db),
      v = await c.add(fixture(), context());
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
      'get_event_details',
      'search_events',
      'search_scholarships',
    ]);
    const search = () => client.callTool({ name: 'search_events', arguments: {} });
    assert.equal((await search()).structuredContent.events.length, 0);
    await approve(c, v.slug, 1, context());
    await grantFixture(db, v.slug);
    const published = await search();
    assert.equal(published.structuredContent.events.length, 1);
    assert.equal(
      published.structuredContent.events[0].canonical_url,
      'https://community.example.net/events/' + v.slug + '/',
    );
    const skills = new SkillsClient(client);
    assert.equal(skills.supported, true);
    const listing = await skills.list();
    assert.equal(listing.skills.length, 4);
    assert.equal(listing.invalid.length, 0);
    for (const skill of listing.skills) {
      const manifest = await skills.read(skill);
      assert.equal(manifest.verified, true);
      assert.ok(manifest.body);
      const contract = await skills.read(skill, 'references/search-contract.md');
      assert.equal(contract.verified, true);
      assert.match(contract.text, /search_events/);
    }
    await c.emergencyUnpublish(v.slug, context());
    assert.equal((await search()).structuredContent.events.length, 0);
  } finally {
    await client.close();
    sqlite.close();
  }
});

test('natural intent applies event fee and networking filters without exposing drafts', async () => {
  const { interpret, intentQuery } = await import('../shared/search/intent.mjs');
  const { db, sqlite } = database();
  try {
    const c = catalog(db),
      env = { ...envFor(db), NATURAL_SEARCH_ENABLED: 'true' };
    for (const [name, fee, networking, publish] of [
      ['match', 'free', 'yes', true],
      ['paid', 'paid', 'yes', true],
      ['without-social', 'free', 'no', true],
      ['draft', 'free', 'yes', false],
    ]) {
      const v = await c.add(
        fixture({
          name,
          url: 'https://events.example.net/' + name,
          category: 'meetup',
          tags: ['go'],
          fee_kind: fee,
          networking,
        }),
        context(),
      );
      if (publish) {
        await approve(c, v.slug, 1, context());
        await grantFixture(db, v.slug);
      }
    }
    const intent = interpret('懇親会付きで参加費無料のGo勉強会');
    assert.equal(intent.status, 'ready');
    const response = await listApi(req('/api/events?' + intentQuery(intent.args)), env);
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).events.map((e) => e.name),
      ['match'],
    );
    const post = (q) =>
      new Request('https://community.example.net/events/ai/', {
        method: 'POST',
        headers: {
          Origin: 'https://community.example.net',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query: q }),
      });
    const preview = await (
      await naturalSearchPage(post('懇親会付きで参加費無料のGo勉強会'), env)
    ).text();
    assert.match(preview, /networking=yes/);
    assert.match(preview, /fee=free/);
    const unsupported = await (
      await naturalSearchPage(post('懇親会の参加費無料のGo勉強会'), env)
    ).text();
    assert.doesNotMatch(unsupported, /この条件で検索する/);
  } finally {
    sqlite.close();
  }
});

test('support filter UI describes student scope and natural search asks when scope is unknown', async () => {
  const { db, sqlite } = database();
  try {
    const env = { ...envFor(db), NATURAL_SEARCH_ENABLED: 'true' };
    const list = await (await listPage(req('/events/'), env)).text();
    assert.match(list, /交通費支援あり（学生向け）/);
    assert.match(list, /宿泊費支援あり（学生向け）/);
    const post = (q) =>
      new Request('https://community.example.net/events/ai/', {
        method: 'POST',
        headers: {
          Origin: 'https://community.example.net',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query: q }),
      });
    const unclear = await (await naturalSearchPage(post('交通費支援のある勉強会'), env)).text();
    assert.match(unclear, /学生向けの個別支援/);
    assert.doesNotMatch(unclear, /この条件で検索する/);
    const clear = await (
      await naturalSearchPage(post('学生支援と交通費支援のある勉強会'), env)
    ).text();
    assert.match(clear, /travelSupport=true/);
    assert.match(clear, /学生向け/);
  } finally {
    sqlite.close();
  }
});

test('LLM-assisted natural search discloses what is sent and keeps conditions rule-made', async () => {
  const { db, sqlite } = database();
  try {
    const sent = [];
    const ai = {
      run: async (_m, input) => {
        sent.push(input.messages.at(-1).content);
        return { response: { verdict: 'filler' } };
      },
    };
    const base = { ...envFor(db), NATURAL_SEARCH_ENABLED: 'true' };
    const env = {
      ...base,
      LLM_INTENT_ENABLED: 'true',
      AI: ai,
      LLM_RATE_LIMIT: { limit: async () => ({ success: true }) },
    };
    const post = (q) =>
      new Request('https://community.example.net/events/ai/', {
        method: 'POST',
        headers: {
          Origin: 'https://community.example.net',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ query: q }),
      });
    const q = '広島あたりでRustの勉強会ってある？';
    const off = await (await naturalSearchPage(post(q), base)).text();
    assert.match(off, /LLMは使用しません/);
    assert.doesNotMatch(off, /この条件で検索する/);
    const on = await (await naturalSearchPage(post(q), env)).text();
    assert.deepEqual(sent, ['あたりって']);
    assert.match(on, /その語句だけ（入力全体ではありません）/);
    assert.match(on, /条件はルールが抽出しました/);
    assert.match(on, /「あたりって」/);
    assert.match(on, /この条件で検索する/);
    assert.match(on, /prefecture=/);
    assert.match(on, /tag=rust/);
    const rules = await (await naturalSearchPage(post('大阪でGoの勉強会'), env)).text();
    assert.equal(sent.length, 1);
    assert.match(rules, /元の入力は外部AIへ送信しません/);
  } finally {
    sqlite.close();
  }
});

test('Connpass imports are private review items with a shared daily provider quota', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const policy = JSON.stringify([{ origin: 'https://connpass.com', pathPrefix: '/event' }]);
    let now = Date.UTC(2026, 11, 23);
    const service = discovery(db, { policy, enabled: true, clock: () => now });
    const url = 'https://go-meetup.connpass.com/event/123/';
    const candidate = {
      fields: { name: 'Go Meetup', start: '2027-01-20T19:00+09:00' },
      provenance: { url, method: 'connpass-api-v2', checked_at: new Date(now).toISOString() },
      field_sources: {
        name: { url, method: 'connpass-api-v2', field: 'title' },
      },
      requiresReview: true,
    };

    assert.deepEqual(await service.importReviewCandidates([{ url, candidate }]), { imported: 1 });
    const [review] = await service.review();
    assert.equal(review.canonical_url, url);
    assert.equal(JSON.parse(review.result_json).requiresReview, true);
    const item = sqlite
      .prepare(
        'SELECT item_index,state,item_json FROM discovery_items WHERE candidate_id=? AND generation=?',
      )
      .get(review.id, review.version);
    assert.equal(item.item_index, 0);
    assert.equal(item.state, 'REVIEW');
    assert.equal(JSON.parse(item.item_json).fields.name, 'Go Meetup');
    assert.deepEqual(await service.importReviewCandidates([{ url, candidate }]), { imported: 0 });

    assert.equal(
      (
        await service.reserveProviderRequest('connpass', {
          intervalMs: 60 * 60 * 1000,
          dailyLimit: 24,
        })
      ).reserved,
      true,
    );
    assert.equal(
      (
        await service.reserveProviderRequest('connpass', {
          intervalMs: 60 * 60 * 1000,
          dailyLimit: 24,
        })
      ).reason,
      'interval',
    );
    for (let i = 1; i < 24; i++) {
      now += 60 * 60 * 1000;
      assert.equal(
        (
          await service.reserveProviderRequest('connpass', {
            intervalMs: 60 * 60 * 1000,
            dailyLimit: 24,
          })
        ).reserved,
        true,
      );
    }
    assert.equal(
      (
        await service.reserveProviderRequest('connpass', {
          intervalMs: 60 * 60 * 1000,
          dailyLimit: 24,
        })
      ).reason,
      'daily_limit',
    );
  } finally {
    sqlite.close();
  }
});

test('Connpass import state prevents repeated targets and allows undecided reviews to retry after expiry', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const policy = JSON.stringify([{ origin: 'https://connpass.com', pathPrefix: '/event' }]);
    let now = Date.UTC(2026, 11, 24);
    const service = discovery(db, { policy, enabled: true, clock: () => now });
    const urls = [
      'https://go-meetup.connpass.com/event/123/',
      'https://go-meetup.connpass.com/event/456/',
      'https://go-meetup.connpass.com/event/789/',
    ];
    const timestamp = new Date(now).toISOString();
    for (const url of urls) {
      sqlite
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .run(url, timestamp);
    }
    assert.deepEqual((await service.sharedConnpassEventIds()).sort(), ['123', '456', '789']);

    const candidate = (url, name) => ({
      fields: { name, start: '2027-01-20T19:00+09:00' },
      provenance: { url, method: 'connpass-api-v2', checked_at: timestamp },
      field_sources: { name: { url, method: 'connpass-api-v2', field: 'title' } },
      requiresReview: true,
    });
    assert.deepEqual(
      await service.importReviewCandidates(
        urls.map((url, index) => ({ url, candidate: candidate(url, 'Go Meetup ' + index) })),
      ),
      { imported: 3 },
    );
    assert.deepEqual(await service.sharedConnpassEventIds(), []);

    sqlite
      .prepare('UPDATE discovery_candidates SET state=?,updated_at=? WHERE canonical_url=?')
      .run('REJECTED', timestamp, urls[0]);
    sqlite
      .prepare('UPDATE discovery_candidates SET state=?,updated_at=? WHERE canonical_url=?')
      .run('REJECTED', timestamp, urls[1]);

    now += 8 * 86400000;
    assert.equal(await service.purgeExpired(), 3);
    assert.deepEqual(await service.sharedConnpassEventIds(), ['789']);
    assert.deepEqual(
      sqlite
        .prepare('SELECT event_id,state FROM connpass_import_state ORDER BY event_id')
        .all()
        .map(({ event_id, state }) => ({ event_id, state })),
      [
        { event_id: '123', state: 'REJECTED' },
        { event_id: '456', state: 'REJECTED' },
      ],
    );
  } finally {
    sqlite.close();
  }
});
test('Connpass import state preserves decisions and defers missing events', async () => {
  let now = Date.parse('2026-12-24T00:00:00.000Z');
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    const service = discovery(db, { enabled: true, policy: '[]', clock: () => now });
    const share = async (id) =>
      db
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .bind(`https://go-meetup.connpass.com/event/${id}`, new Date(now).toISOString())
        .run();
    const candidate = (url) => ({
      url,
      candidate: {
        fields: { name: 'Go Meetup' },
        provenance: { url },
        requiresReview: true,
      },
    });
    const url123 = 'https://go-meetup.connpass.com/event/123/';
    await share('123');
    assert.deepEqual(await service.sharedConnpassEventIds(0), ['123']);
    await service.importReviewCandidates([candidate(url123)]);
    let state = await db
      .prepare('SELECT state FROM connpass_import_state WHERE event_id=?')
      .bind('123')
      .first();
    assert.equal(state.state, 'REVIEW');
    const row = await db
      .prepare('SELECT id,version FROM discovery_candidates WHERE canonical_url=?')
      .bind(url123)
      .first();
    assert.equal(await service.reject(row.id, row.version), true);
    state = await db
      .prepare('SELECT state FROM connpass_import_state WHERE event_id=?')
      .bind('123')
      .first();
    assert.equal(state.state, 'REJECTED');
    await db
      .prepare('UPDATE discovery_candidates SET expires_at=? WHERE id=?')
      .bind('2000-01-01T00:00:00.000Z', row.id)
      .run();
    await service.purgeExpired();
    assert.equal(
      await db.prepare('SELECT id FROM discovery_candidates WHERE id=?').bind(row.id).first(),
      null,
    );
    assert.deepEqual(await service.sharedConnpassEventIds(0), []);

    await share('456');
    assert.deepEqual(await service.sharedConnpassEventIds(0), ['456']);
    assert.equal(await service.markConnpassRetry(['456']), 1);
    state = await db
      .prepare('SELECT state,retry_at FROM connpass_import_state WHERE event_id=?')
      .bind('456')
      .first();
    assert.equal(state.state, 'RETRY');
    assert.ok(Date.parse(state.retry_at) > now);
    assert.deepEqual(await service.sharedConnpassEventIds(0), []);
    now += 7 * 86400000;
    assert.deepEqual(await service.sharedConnpassEventIds(0), ['456']);

    const url456 = 'https://go-meetup.connpass.com/event/456/';
    await service.importReviewCandidates([candidate(url456)]);
    state = await db
      .prepare('SELECT state,retry_at,canonical_url FROM connpass_import_state WHERE event_id=?')
      .bind('456')
      .first();
    assert.equal(state.state, 'REVIEW');
    assert.equal(state.retry_at, null);
    assert.equal(state.canonical_url, url456);
    assert.deepEqual(await service.sharedConnpassEventIds(0), []);
  } finally {
    sqlite.close();
  }
});
test('Connpass retry state excludes failed IDs until due and clears after successful import', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    let now = Date.UTC(2026, 11, 24);
    const service = discovery(db, {
      policy: JSON.stringify([{ origin: 'https://connpass.com', pathPrefix: '/event' }]),
      enabled: true,
      clock: () => now,
    });
    const urls = [
      'https://go-meetup.connpass.com/event/123/',
      'https://go-meetup.connpass.com/event/456/',
    ];
    const timestamp = new Date(now).toISOString();
    for (const url of urls) {
      sqlite
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .run(url, timestamp);
    }

    assert.deepEqual(await service.sharedConnpassEventIds(), ['123', '456']);
    assert.equal(await service.markConnpassRetry(['123'], 60000), 1);
    assert.deepEqual(await service.sharedConnpassEventIds(), ['456']);

    now += 60000;
    assert.deepEqual(await service.sharedConnpassEventIds(), ['123', '456']);
    const candidate = {
      fields: { name: 'Go Meetup' },
      provenance: {
        url: urls[0],
        method: 'connpass-api-v2',
        checked_at: new Date(now).toISOString(),
      },
      requiresReview: true,
    };
    assert.deepEqual(await service.importReviewCandidates([{ url: urls[0], candidate }]), {
      imported: 1,
    });
    assert.deepEqual(await service.sharedConnpassEventIds(), ['456']);
    assert.equal(await service.markConnpassRetry(['123']), 0);
    const retryState = sqlite
      .prepare('SELECT state,retry_at FROM connpass_import_state WHERE event_id=?')
      .get('123');
    assert.equal(retryState.state, 'REVIEW');
    assert.equal(retryState.retry_at, null);

    const url789 = 'https://go-meetup.connpass.com/event/789/';
    sqlite
      .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
      .run(url789, new Date(now).toISOString());
    const detectedId = crypto.randomUUID();
    sqlite
      .prepare(
        "INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at) VALUES(?,?,'DETECTED',?,?,?,?)",
      )
      .run(
        detectedId,
        url789,
        new Date(now).toISOString(),
        new Date(now).toISOString(),
        new Date(now + 86400000).toISOString(),
        new Date(now).toISOString(),
      );
    sqlite
      .prepare("UPDATE discovery_candidates SET state='REVIEW',updated_at=? WHERE id=?")
      .run(new Date(now).toISOString(), detectedId);
    assert.equal(await service.markConnpassRetry(['789']), 0);
    const transitioned = sqlite
      .prepare('SELECT state FROM connpass_import_state WHERE event_id=?')
      .get('789');
    assert.equal(transitioned.state, 'REVIEW');
    assert.deepEqual(await service.sharedConnpassEventIds(), ['456']);
  } finally {
    sqlite.close();
  }
});

test('private MCP pilot requires dedicated auth and only returns approved, shared catalog records', async () => {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const { db, sqlite } = database({ syntheticShared: false });
  const c = catalog(db);
  const token = 'p'.repeat(43); // synthetic test credential
  const endpoint = 'https://mcp.example.net/mcp';
  let requests = 0,
    admissions = 0;
  const limiter = {
    limit: async () => {
      requests++;
      return { success: true };
    },
  };
  const env = {
    EVENTS_DB: db,
    MCP_ACCESS_MODE: 'private_bearer',
    MCP_ENABLED: 'true',
    MCP_RELEASE_APPROVED: 'true',
    CATALOG_ENABLED: 'true',
    PUBLIC_INDEXABLE: 'false', // the Site is not publicly released
    MCP_PILOT_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    MCP_PILOT_TOKEN: token,
    MCP_DAILY_TOOL_LIMIT: '20',
    MCP_PUBLIC_ORIGIN: new URL(endpoint).origin,
    MCP_RATE_LIMIT: limiter,
    MCP_CLIENT_LIMIT: limiter,
    MCP_BUDGET: {
      idFromName: () => 'pilot-budget',
      get: () => ({
        fetch: async () => new Response(null, { status: ++admissions <= 20 ? 204 : 429 }),
      }),
    },
  };
  const rpc = (
    settings = env,
    authorization = '',
    origin,
    url = endpoint,
    method = 'POST',
    params = {},
  ) =>
    handleMcp(
      new Request(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(authorization ? { Authorization: authorization } : {}),
          ...(origin ? { Origin: origin } : {}),
        },
        ...(method === 'POST'
          ? { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params }) }
          : {}),
      }),
      settings,
    );
  const client = new Client({ name: 'private-pilot-test', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: (input, init) => {
      const req = new Request(input, init);
      const headers = new Headers(req.headers);
      headers.set('Authorization', 'Bearer ' + token);
      return handleMcp(new Request(req, { headers }), env);
    },
  });
  try {
    for (const change of [
      { MCP_ENABLED: 'false' },
      { MCP_RELEASE_APPROVED: 'false' },
      { CATALOG_ENABLED: 'false' },
      { MCP_ACCESS_MODE: undefined },
      {
        MCP_ACCESS_MODE: 'anonymous',
        PUBLIC_INDEXABLE: 'true',
        PUBLIC_SITE_URL: 'https://community.example.net/',
        PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
      },
      { MCP_PILOT_TOKEN: undefined },
      { MCP_PILOT_EXPIRES_AT: '2020-01-01T00:00:00Z' },
      { MCP_DAILY_TOOL_LIMIT: '21' },
      { MCP_DAILY_TOOL_LIMIT: '0' },
      { MCP_SKILLS_ENABLED: 'true' },
    ])
      assert.equal((await rpc({ ...env, ...change }, 'Bearer ' + token)).status, 404);
    assert.equal((await rpc()).status, 401);
    assert.equal((await rpc(env, 'Bearer ' + 'x'.repeat(43))).status, 401);
    assert.equal((await rpc(env, 'Bearer ' + token, 'https://unapproved.example.net')).status, 403);
    assert.equal(
      (await rpc(env, 'Bearer ' + token, undefined, endpoint + '?token=not-allowed')).status,
      404,
    );
    assert.equal(
      (await rpc(env, 'Bearer ' + token, undefined, 'https://other.example.net/mcp')).status,
      404,
    );
    assert.equal((await rpc(env, 'Bearer ' + token, undefined, endpoint, 'GET')).status, 405);
    assert.equal(requests, 0);
    assert.equal(admissions, 0);
    const visible = await c.add(
      fixture({
        name: 'pilot-visible',
        url: 'https://events.example.net/pilot-visible',
        tags: ['go'],
      }),
      context(),
    );
    const unshared = await c.add(
      fixture({
        name: 'pilot-unshared',
        url: 'https://events.example.net/pilot-unshared',
        tags: ['go'],
      }),
      context(),
    );
    const draft = await c.add(
      fixture({ name: 'pilot-draft', url: 'https://events.example.net/pilot-draft', tags: ['go'] }),
      context(),
    );
    for (const url of [
      'https://events.example.net/pilot-visible',
      'https://events.example.net/pilot-draft',
    ])
      sqlite
        .prepare('INSERT INTO community_shared_urls VALUES(?,?)')
        .run(url, new Date().toISOString());
    await approve(c, visible.slug, 1, context());
    await grantFixture(db, visible.slug);
    await approve(c, unshared.slug, 1, context());
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
      'get_event_details',
      'search_events',
      'search_scholarships',
    ]);
    const search = () => client.callTool({ name: 'search_events', arguments: { limit: 10 } });
    const details = (slug) => client.callTool({ name: 'get_event_details', arguments: { slug } });
    const hit = await search();
    assert.equal(hit.isError ?? false, false);
    assert.deepEqual(
      hit.structuredContent.events.map((x) => x.slug),
      [visible.slug],
    );
    const ev = hit.structuredContent.events[0];
    assert.equal(ev.official_url, 'https://events.example.net/pilot-visible');
    assert.equal(ev.canonical_url, null);
    assert.ok(
      !Object.hasOwn(ev, 'description') &&
        !Object.hasOwn(ev, 'actor_id') &&
        !Object.hasOwn(ev, 'identity_key'),
    );
    assert.equal(
      hit.structuredContent.limitations[0],
      'Only approved catalog entries with a current occurrence grant and confirmed country JP, based on either an attested shared official URL or a current reviewed independent official source policy and matching proof; not an exhaustive event search.',
    );
    assert.match(hit.structuredContent.limitations.at(-1), /site detail links are unavailable/);
    assert.equal((await details(visible.slug)).structuredContent.event.canonical_url, null);
    assert.equal((await details(unshared.slug)).isError, true);
    assert.equal((await details(draft.slug)).isError, true);
    const projectSearch = () =>
      client.callTool({ name: 'search_events', arguments: { projectTags: ['go'] } });
    const project = await projectSearch();
    assert.deepEqual(
      project.structuredContent.events.map((e) => e.slug),
      [visible.slug],
    );
    assert.equal(project.structuredContent.events[0].canonical_url, null);
    assert.deepEqual(project.structuredContent.events[0].project_fit.matched_tags, ['go']);
    assert.ok(
      project.structuredContent.limitations.some((x) =>
        x.includes('site detail links are unavailable'),
      ),
    );
    await c.emergencyUnpublish(visible.slug, context());
    assert.equal((await projectSearch()).structuredContent.events.length, 0);
    assert.equal((await search()).structuredContent.events.length, 0);
    assert.equal((await details(visible.slug)).isError, true);
    assert.equal(
      (
        await rpc(
          { ...env, MCP_RATE_LIMIT: { limit: async () => ({ success: false }) } },
          'Bearer ' + token,
        )
      ).status,
      429,
    );
  } finally {
    await client.close();
    sqlite.close();
  }
});

test('private pilot expiration during the detail read never starts history SQL', async (t) => {
  const { executeTool } = await import('../shared/mcp/server.mjs');
  const { db, sqlite } = database();
  try {
    const c = catalog(db);
    const visible = await c.add(fixture(), context());
    await approve(c, visible.slug, 1, context());
    const expires = Date.parse('2027-01-05T00:00:00Z');
    let now = expires - 1000,
      sqlReads = 0;
    t.mock.method(Date, 'now', () => now);
    const delayed = {
      withSession() {
        return delayed;
      },
      prepare(sql) {
        return {
          bind(...args) {
            return {
              first: async () => {
                sqlReads++;
                const row = await db
                  .prepare(sql)
                  .bind(...args)
                  .first();
                now = expires;
                return row;
              },
              all: async () => {
                sqlReads++;
                return db
                  .prepare(sql)
                  .bind(...args)
                  .all();
              },
            };
          },
        };
      },
    };
    await assert.rejects(
      executeTool('get_event_details', { slug: visible.slug }, delayed, null, () => now < expires),
      /pilot inactive/,
    );
    assert.equal(sqlReads, 1);
  } finally {
    sqlite.close();
  }
});

test('provider due lookup is read-only and matches atomic interval, backoff, UTC daily cap', async () => {
  const { db, sqlite } = database({ syntheticShared: false });
  try {
    let now = Date.parse('2027-01-01T23:50:00Z');
    const service = discovery(db, { enabled: true, clock: () => now });
    const quota = { intervalMs: 60000, dailyLimit: 1 };
    const row = () =>
      sqlite.prepare('SELECT * FROM discovery_provider_limits WHERE provider=?').get('connpass');
    assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
    assert.equal(row(), undefined);
    assert.equal((await service.reserveProviderRequest('connpass', quota)).reserved, true);
    const saved = row();
    assert.deepEqual(await service.providerRequestDue('connpass', quota), {
      due: false,
      reason: 'daily_limit',
    });
    assert.deepEqual(row(), saved);
    await service.deferProviderRequest('connpass', 30 * 60000);
    now += 15 * 60000;
    assert.deepEqual(await service.providerRequestDue('connpass', quota), {
      due: false,
      reason: 'interval',
    });
    assert.equal((await service.reserveProviderRequest('connpass', quota)).reason, 'interval');
    now += 15 * 60000;
    assert.deepEqual(await service.providerRequestDue('connpass', quota), { due: true });
    assert.equal((await service.reserveProviderRequest('connpass', quota)).requests, 1);
    assert.equal(row().day, '2027-01-02');
    await assert.rejects(
      service.providerRequestDue('bad provider', quota),
      /invalid provider quota/,
    );
    await assert.rejects(
      service.providerRequestDue('connpass', { ...quota, dailyLimit: 0 }),
      /invalid provider quota/,
    );
  } finally {
    sqlite.close();
  }
});

test('official navigation attribution changes only the public HTML CTA after a grant', async () => {
  const { db, sqlite } = database();
  try {
    const url = 'https://events.example.net/conference?id=123&lang=ja',
      c = catalog(db),
      v = await c.add(fixture({ url }), context());
    await approve(c, v.slug, 1, context());
    const originalEnv = envFor(db);
    const env = {
      ...originalEnv,
      OFFICIAL_NAVIGATION_UTM_URLS: JSON.stringify([url, fixture().support_url]),
    };
    const path = '/events/' + v.slug + '/';
    assert.equal((await detailPage(req(path), env, v.slug)).status, 404);
    await grantFixture(db, v.slug);
    const original = await (await detailPage(req(path), originalEnv, v.slug)).text();
    assert.match(
      original,
      /href="https:\/\/events\.example\.net\/conference\?id=123&amp;lang=ja" data-analytics-event="official-event"/,
    );
    const tagged = await (await detailPage(req(path), env, v.slug)).text();
    assert.match(
      tagged,
      /href="https:\/\/events\.example\.net\/conference\?id=123&amp;lang=ja&amp;utm_source=techsaba" data-analytics-event="official-event"/,
    );
    assert.match(tagged, /href="https:\/\/events\.example\.net\/support" rel=/);
    assert.ok(
      tagged.includes('出典：<a href="https://events.example.net/conference?id=123&amp;lang=ja"'),
    );
    assert.equal(
      (await (await detailApi(req('/api/events/' + v.slug), env, v.slug)).json()).url,
      url,
    );
    assert.equal((await catalog(db, { communityOnly: true }).get(v.slug)).url, url);
  } finally {
    sqlite.close();
  }
});

test('MCP project reverse search ranks exact approved tags, keeps hard filters and uncertainty', async () => {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
  const { db, sqlite } = database({ syntheticShared: false });
  const c = catalog(db);
  let reads = 0;
  let admitted = 0;
  // Count SQL statements on the caller-facing read path, not seed/editor operations.
  const measured = {
    prepare(sql) {
      reads++;
      assert.match(sql, /^SELECT /);
      return db.prepare(sql);
    },
    withSession() {
      return this;
    },
  };
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    ...envFor(measured),
    MCP_ENABLED: 'true',
    MCP_ACCESS_MODE: 'anonymous',
    MCP_RELEASE_APPROVED: 'true',
    MCP_PUBLIC_ORIGIN: 'https://mcp.example.net',
    MCP_DAILY_TOOL_LIMIT: '100',
    MCP_RATE_LIMIT: limiter,
    MCP_CLIENT_LIMIT: limiter,
    MCP_BUDGET: {
      idFromName: () => 1,
      get: () => ({
        fetch: async () => {
          admitted++;
          return new Response(null, { status: 204 });
        },
      }),
    },
  };
  const client = new Client({ name: 'project-fit-synthetic', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(env.MCP_PUBLIC_ORIGIN + '/mcp'), {
    fetch: (input, init) => handleMcp(new Request(input, init), env),
  });
  const program = {
    id: 'travel-vocational',
    name: 'Synthetic student travel',
    url: 'https://events.example.net/offer',
    travel_support: 'yes',
    vocational_eligible: 'yes',
    deadline: '2089-12-20T23:59+09:00',
  };
  async function seed(name, changes = {}, state = 'grant') {
    const raw = fixture({
      name,
      url: 'https://events.example.net/project/' + name,
      category: 'hackathon',
      tags: ['go'],
      scholarship_programs: [program],
      deadline: '2089-12-20T23:59+09:00',
      ...changes,
    });
    const record = await c.add(raw, context());
    if (state !== 'draft') await approve(c, record.slug, 1, context());
    if (state === 'grant') {
      await db
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .bind(raw.url, raw.source_checked_at)
        .run();
      await grantFixture(db, record.slug);
    }
    return record;
  }
  try {
    const two = await seed('two-tags', {
      tags: ['go', 'typescript'],
      start: '2090-01-22T10:00+09:00',
      end: '2090-01-22T18:00+09:00',
    });
    const one = await seed('one-tag-unknown', {
      registration: 'unknown',
      deadline: null,
      tags: ['go'],
    });
    await seed('no-tag', { tags: ['python'] });
    await seed('closed', { registration: 'closed', tags: ['go', 'typescript'] });
    await seed('expired-deadline', {
      deadline: '2025-01-01T10:00+09:00',
      tags: ['go', 'typescript'],
    });
    await seed('ongoing', { start: '2025-01-01T10:00+09:00', tags: ['go', 'typescript'] });
    await seed('unknown-country', {
      format: 'online',
      address_country: null,
      address_region: null,
      address_locality: null,
      venue_name: null,
      street_address: null,
      location: null,
      tags: ['go', 'typescript'],
    });
    await seed('draft-three', { tags: ['go', 'typescript', 'backend'] }, 'draft');
    await seed('ungranted-three', { tags: ['go', 'typescript', 'backend'] }, 'approve');
    await seed('other-location', {
      address_region: '東京都',
      address_locality: '千代田区',
      location: '東京都',
      tags: ['go', 'typescript'],
    });
    await seed('split-support', {
      tags: ['go', 'typescript'],
      scholarship_programs: [
        { ...program, id: 'travel-only', vocational_eligible: 'no' },
        { ...program, id: 'vocational-only', travel_support: 'no' },
      ],
    });
    // A known child tag is not an exact parent project-tag match.
    await seed('child-only', { tags: ['aws'] });
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 3);
    const args = {
      projectTags: ['typescript', 'go'],
      category: 'hackathon',
      region: 'kansai',
      travelSupport: true,
      vocationalEligible: true,
      support: 'deadline_future',
    };
    reads = 0;
    admitted = 0;
    const result = await client.callTool({ name: 'search_events', arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    assert.equal(reads, 1);
    assert.equal(admitted, 1);
    const output = result.structuredContent;
    assert.deepEqual(
      output.events.map((e) => e.slug),
      [two.slug, one.slug],
    );
    assert.deepEqual(output.events[0].project_fit.matched_tags, ['go', 'typescript']);
    assert.equal(output.events[0].project_fit.matched_tag_count, 2);
    assert.equal(output.events[0].project_fit.general_attendance_eligibility, 'unverified');
    assert.equal(output.events[0].stale, true);
    assert.equal(output.events[0].project_fit.application_status, 'needs_official_confirmation');
    assert.equal(output.events[0].official_url, 'https://events.example.net/project/two-tags');
    assert.equal(output.events[0].editorial_note, EDITORIAL_NOTE);
    assert.deepEqual(output.events[0].matching_scholarship_ids, ['travel-vocational']);
    assert.deepEqual(output.events[1].project_fit.unmatched_project_tags, ['typescript']);
    assert.equal(output.events[1].registration_state, 'unknown');
    assert.equal(output.events[1].project_fit.application_status, 'needs_official_confirmation');
    assert.equal(output.events[1].registration_deadline, null);
    assert.ok(output.limitations.some((x) => x.includes('General attendance eligibility')));
    assert.ok(
      output.events.every((e) => !Object.hasOwn(e, 'description') && !Object.hasOwn(e, 'actor_id')),
    );
    const first = await client.callTool({
      name: 'search_events',
      arguments: { ...args, limit: 1 },
    });
    assert.deepEqual(
      first.structuredContent.events.map((e) => e.slug),
      [two.slug],
    );
    assert.equal(first.structuredContent.hasNext, true);
    const second = await client.callTool({
      name: 'search_events',
      arguments: { ...args, projectTags: ['go', 'typescript'], limit: 1, page: 2 },
    });
    assert.deepEqual(
      second.structuredContent.events.map((e) => e.slug),
      [one.slug],
    );
    const broad = await client.callTool({
      name: 'search_events',
      arguments: { projectTags: ['cloud'] },
    });
    assert.equal(broad.structuredContent.events.length, 0);
    const ordinary = await client.callTool({
      name: 'search_events',
      arguments: { tag: 'go', category: 'hackathon', limit: 10 },
    });
    assert.ok(ordinary.structuredContent.events.some((e) => e.name === 'closed'));
    assert.ok(ordinary.structuredContent.events.every((e) => !Object.hasOwn(e, 'project_fit')));
    const noScope = await client.callTool({
      name: 'search_events',
      arguments: { ...args, tag: 'python' },
    });
    assert.equal(noScope.structuredContent.events.length, 0);
    for (const bad of [
      { projectTags: [] },
      { projectTags: ['go', 'go'] },
      { projectTags: ['go', 'typescript', 'backend', 'cloud'] },
      { projectTags: ['https://example.net/private'] },
      { projectTags: ['go'], q: 'private project' },
      { projectTags: ['go'], sort: 'date' },
      { projectTags: ['go'], repository: 'https://example.net/private' },
    ]) {
      assert.throws(() => validateArgs('search_events', bad));
    }
    assert.throws(() => validateArgs('search_scholarships', { projectTags: ['go'] }));
    for (const unsafe of [{ q: 'private project' }, { limit: 12 }, { offset: 191 }]) {
      await assert.rejects(
        () =>
          catalog(db, { communityOnly: true }).list({
            projectTags: ['go'],
            country: 'JP',
            limit: 6,
            ...unsafe,
          }),
        InputError,
      );
    }
    await assert.rejects(
      () => catalog(db).list({ projectTags: ['go'], country: 'JP', limit: 6 }),
      InputError,
    );
    reads = 0;
    const invalid = await client.callTool({
      name: 'search_events',
      arguments: { projectTags: ['go'], q: 'private project' },
    });
    assert.equal(invalid.isError, true);
    assert.equal(reads, 0);
    assert.ok(!JSON.stringify(invalid).includes('private project'));
    const { executeTool } = await import('../shared/mcp/server.mjs');
    reads = 0;
    await assert.rejects(
      () => executeTool('search_events', args, measured, null, () => false),
      /pilot inactive/,
    );
    assert.equal(reads, 0);
    let guard = 0;
    await assert.rejects(
      () => executeTool('search_events', args, measured, null, () => ++guard === 1),
      /pilot inactive/,
    );
    assert.equal(reads, 1);
    const boundary = Date.parse('2089-12-20T23:59+09:00');
    const exact = await catalog(db, { communityOnly: true }).list({
      projectTags: ['go', 'typescript'],
      country: 'JP',
      limit: 6,
      now: boundary,
    });
    assert.ok(!exact.some((e) => e.slug === two.slug));
    assert.ok(exact.some((e) => e.slug === one.slug));
    const tie = await seed('tie-one', { tags: ['go'], registration: 'unknown', deadline: null });
    const tied = await client.callTool({ name: 'search_events', arguments: args });
    assert.deepEqual(
      tied.structuredContent.events.map((e) => e.slug),
      [two.slug, ...[one.slug, tie.slug].sort()],
    );
    await occurrenceAction(db, { action: 'revoke', slug: two.slug }, context());
    const revoked = await client.callTool({ name: 'search_events', arguments: args });
    assert.deepEqual(
      revoked.structuredContent.events.map((e) => e.slug),
      [one.slug, tie.slug].sort(),
    );
  } finally {
    await client.close();
    sqlite.close();
  }
});

test('project fit distinguishes catalog-reported open from incomplete and stale facts', async () => {
  const { projectFit } = await import('../shared/mcp/contract.mjs');
  const event = {
    tags: ['go'],
    registration_state: 'open',
    deadline: '2090-01-01T12:00+09:00',
    stale: false,
    event_recheck_required: false,
  };
  assert.equal(
    projectFit(event, ['go', 'typescript']).application_status,
    'catalog_reported_open_verify_official',
  );
  for (const change of [
    { deadline: null },
    { stale: true },
    { event_recheck_required: true },
    { registration_state: 'unknown' },
  ]) {
    assert.equal(
      projectFit({ ...event, ...change }, ['go']).application_status,
      'needs_official_confirmation',
    );
  }
  assert.equal(projectFit(event, ['go']).general_attendance_eligibility, 'unverified');
});

test('deadline-filtered ordering preserves exact cutoff, ties, offset, visibility and other sorts', async () => {
  const { db, sqlite } = database();
  try {
    const now = Date.parse('2089-12-20T00:00:00Z');
    const editor = catalog(db);
    const reader = catalog(db, { communityOnly: true });
    const seed = async (
      name,
      deadline,
      { visible = true, category = 'conference', tags = ['go'] } = {},
    ) => {
      const entry = await editor.add(
        fixture({
          name,
          deadline,
          category,
          tags,
          url: 'https://events.example.net/deadline-fixture/' + name,
        }),
        context(),
      );
      await approve(editor, entry.slug, 1, context());
      if (visible) await grantFixture(db, entry.slug);
      return entry.slug;
    };
    const p = await seed('passed', '2089-12-19T00:00Z');
    const e = await seed('equal', '2089-12-20T00:00Z');
    const a = await seed('future-a', '2089-12-21T00:00Z');
    const b = await seed('future-b', '2089-12-21T00:00Z');
    const c = await seed('future-c', '2089-12-22T00:00Z', {
      category: 'meetup',
      tags: ['typescript'],
    });
    const u = await seed('unknown', null);
    await seed('hidden', '2089-12-20T00:01Z', { visible: false });
    const revoked = await seed('revoked', '2089-12-20T00:02Z');
    await occurrenceAction(db, { action: 'revoke', slug: revoked }, context());
    const ties = [a, b].sort();
    const future = [...ties, c];
    const slugs = async (options) =>
      (await reader.list({ now, sort: 'deadline', ...options })).map((row) => row.slug);
    assert.deepEqual(await slugs({ deadline: 'future' }), future);
    assert.deepEqual(await slugs({ deadline: 'future', offset: 1, limit: 2 }), future.slice(1));
    assert.deepEqual(await slugs({ deadline: 'passed' }), [p, e]);
    assert.deepEqual(await slugs({ deadline: 'passed', offset: 1, limit: 1 }), [e]);
    assert.deepEqual(await slugs({ deadline: 'unknown' }), [u]);
    assert.deepEqual(await slugs({}), [...future, u, p, e]);
    assert.deepEqual(
      await slugs({ deadline: 'future', category: 'conference', tag: 'go', q: 'future' }),
      ties,
    );
    assert.deepEqual(
      await slugs({ deadline: 'passed', category: 'conference', tag: 'go', q: 'equal' }),
      [e],
    );
    assert.deepEqual(await slugs({ deadline: 'future', sort: 'date' }), [...future].sort());
  } finally {
    sqlite.close();
  }
});
