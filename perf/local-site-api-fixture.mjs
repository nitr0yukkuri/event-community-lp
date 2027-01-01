import { grantFixture } from '../tests/fixtures/occurrence-grant.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';

const configPath = resolve('workers/discovery/wrangler.example.toml');
const wranglerPath = resolve('node_modules/wrangler/bin/wrangler.js');
const marker = 'synthetic-site-fixture.json';
const fixtureName = /^event-site-api-k6-[A-Za-z0-9]+$/;
const slugPattern = /^event-[a-f0-9-]{36}$/i;

function validRows(rows) {
  return Number.isInteger(rows) && rows >= 40 && rows <= 1000;
}

// Only a fixture created by this harness in the OS temporary directory can be reopened.
export async function checkLocalFixture(persist) {
  const root = await realpath(tmpdir());
  assert.ok(typeof persist === 'string' && fixtureName.test(basename(persist)));
  assert.equal(dirname(resolve(persist)), root);
  assert.equal(await realpath(persist), resolve(persist));
  const f = JSON.parse(await readFile(join(persist, marker), 'utf8'));
  assert.equal(f.kind, 'synthetic-site-fixture-v1');
  assert.ok(validRows(f.rows));
  assert.match(f.eventSlug, slugPattern);
  return f;
}

async function proxyFor(persist) {
  return getPlatformProxy({
    configPath,
    remoteBindings: false,
    persist: { path: join(persist, 'v3') },
  });
}

export async function openLocalFixture(persist) {
  await checkLocalFixture(persist);
  return proxyFor(persist);
}

export async function createLocalFixture(rows = 100, { country = null } = {}) {
  assert.ok(validRows(rows));
  assert.ok(country === null || country === 'JP');
  const persist = await mkdtemp(join(await realpath(tmpdir()), 'event-site-api-k6-'));
  let proxy;
  try {
    let sequence = 0;
    const context = () => ({
      actorId: '123456789012345678',
      operationId: String(223456789012345678n + BigInt(++sequence)),
      capabilities: ['catalog:review', 'catalog:approve'],
    });
    const checkedAt = new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const dateAt = (i, hour) =>
      new Date(Date.UTC(2090, 0, 1 + (i % 365), hour)).toISOString().replace(/\.\d{3}Z$/, 'Z');
    execFileSync(
      process.execPath,
      [
        wranglerPath,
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
      {
        stdio: 'inherit',
        env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
      },
    );
    proxy = await proxyFor(persist);
    const db = proxy.env.EVENTS_DB;
    const writer = catalog(db);
    let sampleSlug = '';
    for (let i = 0; i < rows; i++) {
      const hasGoTag = i % 2 === 0;
      const event = {
        name: (hasGoTag ? 'Go' : 'Web') + ' synthetic event ' + i,
        url: 'https://events.example.net/perf/' + i,
        start: dateAt(i, 1),
        end: dateAt(i, 9),
        deadline: dateAt(i, 0),
        category: hasGoTag ? 'conference' : 'meetup',
        format: 'online',
        ...(country === 'JP' ? { address_country: 'JP' } : {}),
        description: 'Synthetic event for local API capacity testing only.',
        tags: hasGoTag ? ['go'] : ['web'],
        public_access: 'yes',
        listing_permission: 'yes',
        technical_relevance: 'yes',
        source_checked_at: checkedAt,
      };
      const added = await writer.add(event, context());
      if (i === 0) sampleSlug = added.slug;
      const reviewContext = context();
      const snapshot = (await writer.preview(added.slug)).event;
      const evidence = Object.fromEntries(
        evidenceKeys(snapshot).map((key) => [
          key,
          { url: snapshot.url, checked_at: snapshot.source_checked_at },
        ]),
      );
      await writer.confirmReview(added.slug, 1, snapshot, reviewContext, evidence);
      await writer.action('approve', added.slug, 1, reviewContext);
      await db
        .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
        .bind(event.url, checkedAt)
        .run();
      await grantFixture(db, added.slug, context());
    }
    assert.match(sampleSlug, /^event-[a-f0-9-]{36}$/i);

    const description = { kind: 'synthetic-site-fixture-v1', eventSlug: sampleSlug, rows };
    await writeFile(join(persist, marker), JSON.stringify(description), { flag: 'wx' });
    return { persist, proxy, ...description };
  } catch (error) {
    try {
      await proxy?.dispose();
    } finally {
      await rm(persist, { recursive: true, force: true });
    }
    throw error;
  }
}
