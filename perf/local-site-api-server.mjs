import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { handleWeb } from '../workers/web/index.mjs';

const rows = Number(process.env.PERF_ROWS || 100);
assert.ok(Number.isInteger(rows) && rows >= 40 && rows <= 1000);
const readyFile = process.env.PERF_READY_FILE;
assert.ok(readyFile, 'PERF_READY_FILE is required');

const persist = await mkdtemp(join(tmpdir(), 'event-site-api-k6-'));
const configPath = resolve('workers/discovery/wrangler.example.toml');
const wranglerPath = resolve('node_modules/wrangler/bin/wrangler.js');
let proxy;
let server;
let sequence = 0;
let shuttingDown = false;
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
proxy = await getPlatformProxy({ configPath, persist: { path: join(persist, 'v3') } });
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
}
assert.match(sampleSlug, /^event-[a-f0-9-]{36}$/i);

const workerEnv = {
  ...proxy.env,
  EVENTS_DB: db,
  CATALOG_ENABLED: 'true',
  PUBLIC_INDEXABLE: 'true',
  PUBLIC_GUIDES_INDEXABLE: 'false',
  PUBLIC_SITE_URL: 'https://community.example.net/',
  PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
  NATURAL_SEARCH_ENABLED: 'false',
  PERF_METRICS: process.env.PERF_METRICS || '',
  MEMBERS_KV: {
    get: async () => ({ count: 120, updatedAt: new Date().toISOString() }),
  },
  ASSETS: {
    fetch: async () =>
      new Response('Synthetic static asset', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }),
  },
};
const internalOrigin = new URL(workerEnv.PUBLIC_SITE_URL).origin;
server = createServer(async (incoming, outgoing) => {
  try {
    const bridgeStartedAt = performance.now();
    const requestUrl = new URL(incoming.url || '/', internalOrigin);
    const request = new Request(requestUrl, {
      method: 'GET',
      headers: { accept: String(incoming.headers.accept || '*/*') },
    });
    const requestMetricsEnabled =
      workerEnv.PERF_METRICS === 'true' &&
      String(incoming.headers['x-perf-metrics'] || '').toLowerCase() === 'true';
    const requestEnv = requestMetricsEnabled ? workerEnv : { ...workerEnv, PERF_METRICS: '' };
    let perfRecord;
    const response = await handleWeb(request, requestEnv, (line) => {
      if (!requestMetricsEnabled) return;
      try {
        perfRecord = JSON.parse(line);
      } catch {}
    });
    const bodyReadStartedAt = performance.now();
    const body = Buffer.from(await response.arrayBuffer());
    const bridgeBodyReadMs = performance.now() - bodyReadStartedAt;
    outgoing.statusCode = response.status;
    for (const [name, value] of response.headers) outgoing.setHeader(name, value);
    if (perfRecord) {
      outgoing.setHeader('X-Perf-Worker-Duration-Ms', String(perfRecord.duration_ms));
      outgoing.setHeader('X-Perf-Db-Duration-Ms', String(perfRecord.db_duration_ms));
      outgoing.setHeader('X-Perf-Db-Calls', String(perfRecord.db_calls));
      outgoing.setHeader('X-Perf-Db-Rows-Read', String(perfRecord.db_rows_read));
      outgoing.setHeader('X-Perf-Db-Metadata-Complete', String(perfRecord.db_metadata_complete));
      outgoing.setHeader(
        'X-Perf-Bridge-Processing-Ms',
        String(performance.now() - bridgeStartedAt),
      );
      outgoing.setHeader('X-Perf-Bridge-Body-Read-Ms', String(bridgeBodyReadMs));
      outgoing.setHeader('X-Perf-Response-Bytes', String(body.byteLength));
    }
    outgoing.end(body);
  } catch {
    outgoing.statusCode = 500;
    outgoing.end('Local synthetic API error');
  }
});
server.listen(8788, '127.0.0.1', async () => {
  await writeFile(readyFile, JSON.stringify({ eventSlug: sampleSlug, rows }), 'utf8');
  console.log('local_site_api_ready rows=' + rows);
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (server?.listening) await new Promise((resolveClose) => server.close(resolveClose));
  if (proxy) await proxy.dispose();
  await rm(persist, { recursive: true, force: true });
}
process.once('SIGINT', () => void shutdown().finally(() => process.exit(0)));
process.once('SIGTERM', () => void shutdown().finally(() => process.exit(0)));
