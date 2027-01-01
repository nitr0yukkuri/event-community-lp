// Independent local-only publication sentinel. Never use this fixture for latency metrics.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { rm } from 'node:fs/promises';
import { catalog } from '../shared/catalog/repository.mjs';
import { evidenceKeys } from '../shared/catalog/review.mjs';
import { occurrenceAction } from '../shared/catalog/occurrence-grants.mjs';
import { grantFixture } from '../tests/fixtures/occurrence-grant.mjs';
import { createLocalFixture, openLocalFixture } from './local-site-api-fixture.mjs';
import { localUrl } from './native-site-comparison-contract.mjs';

const fixture = await createLocalFixture(40);
let proxy = fixture.proxy;
let child;
let sequence = 0;
const context = () => ({
  actorId: '123456789012345678',
  operationId: 'native-publication-' + ++sequence,
  capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
});
const event = (name) => ({
  url: 'https://events.example.net/' + name,
  name,
  start: '2090-01-01T00:00:00Z',
  description: 'Local synthetic publication fixture only.',
  category: 'conference',
  format: 'online',
  source_checked_at: '2025-01-01T00:00:00Z',
  public_access: 'yes',
  listing_permission: 'yes',
  technical_relevance: 'yes',
});
const closeProxy = async () => {
  await proxy?.dispose();
  proxy = undefined;
};
async function start() {
  await closeProxy();
  child = fork('perf/local-native-site-child.mjs', ['native', fixture.persist], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
  const current = child;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => end(new Error('native publication probe readiness timeout')),
      60000,
    );
    function end(error) {
      clearTimeout(timer);
      current.off('message', onMessage);
      current.off('exit', onExit);
      current.off('error', end);
      if (error) reject(error);
      else resolve();
    }
    const onExit = () => end(new Error('native publication probe exited'));
    const onMessage = (m) => {
      if (m?.kind === 'ready' && m.mode === 'native') end();
    };
    current.on('message', onMessage);
    current.once('exit', onExit);
    current.once('error', end);
  });
}
async function stop() {
  if (!child) return;
  const current = child;
  child = undefined;
  if (current.exitCode !== null || current.signalCode !== null) return;
  const exited = once(current, 'exit');
  current.send({ kind: 'shutdown' });
  const timer = setTimeout(() => current.kill('SIGKILL'), 10000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
const read = (path) =>
  fetch(localUrl(path), { redirect: 'error', signal: AbortSignal.timeout(5000) });
try {
  let db = proxy.env.EVENTS_DB;
  const writer = catalog(db);
  const approved = await writer.add(event('NativeUngrantSentinel'), context());
  const draft = await writer.add(event('NativeDraftSentinel'), context());
  const snapshot = (await writer.preview(approved.slug)).event;
  await writer.confirmReview(
    approved.slug,
    1,
    snapshot,
    context(),
    Object.fromEntries(
      evidenceKeys(snapshot).map((key) => [
        key,
        { url: snapshot.url, checked_at: snapshot.source_checked_at },
      ]),
    ),
  );
  await writer.action('approve', approved.slug, 1, context());
  // Even with a receipt, an approved Discord-derived occurrence must stay hidden until granted.
  await db
    .prepare('INSERT INTO community_shared_urls(canonical_url,first_shared_at) VALUES(?,?)')
    .bind(snapshot.url, snapshot.source_checked_at)
    .run();
  async function assertVisible(visible) {
    await start();
    try {
      for (const path of [
        '/api/events?q=NativeUngrantSentinel',
        '/events/?q=NativeUngrantSentinel',
        '/events.xml',
        '/events.ics',
        '/sitemap.xml',
      ]) {
        const r = await read(path);
        assert.equal(r.status, 200, path);
        const body = await r.text();
        // HTML can contain the search text itself; check occurrence URL/slug, not echoed form input.
        const approvedToken =
          path === '/sitemap.xml' || path.startsWith('/events/?')
            ? approved.slug
            : 'NativeUngrantSentinel';
        assert.equal(body.includes(approvedToken), visible, path);
        assert.ok(!body.includes('NativeDraftSentinel') && !body.includes(draft.slug), path);
      }
      for (const prefix of ['/api/events/', '/events/']) {
        const suffix = prefix === '/events/' ? '/' : '';
        assert.equal((await read(prefix + approved.slug + suffix)).status, visible ? 200 : 404);
        assert.equal((await read(prefix + draft.slug + suffix)).status, 404);
      }
      const summary = await (await read('/api/events/summary')).json();
      assert.equal(summary.counts.total, fixture.rows + Number(visible));
    } finally {
      await stop();
    }
  }
  await assertVisible(false);
  proxy = await openLocalFixture(fixture.persist);
  db = proxy.env.EVENTS_DB;
  await grantFixture(db, approved.slug, context());
  await assertVisible(true);
  proxy = await openLocalFixture(fixture.persist);
  await occurrenceAction(proxy.env.EVENTS_DB, { action: 'revoke', slug: approved.slug }, context());
  await assertVisible(false);
  console.log(
    'native publication direct HTTP: draft/ungranted denied, grant visible, revoke hidden',
  );
} finally {
  await stop();
  await closeProxy();
  await rm(fixture.persist, { recursive: true, force: true });
}
