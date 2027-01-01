// This launcher is a local-only synthetic benchmark, not a deploy script.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { rm, writeFile } from 'node:fs/promises';
import { createLocalFixture } from './local-site-api-fixture.mjs';
import { fingerprint, localUrl } from './native-site-comparison-contract.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';

const readyFile = process.env.PERF_READY_FILE;
assert.ok(readyFile, 'PERF_READY_FILE is required');
const fixture = await createLocalFixture(100);
let child;
let closing = false;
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
async function shutdown(code) {
  if (closing) return;
  closing = true;
  try {
    await stop();
    await fixture.proxy?.dispose();
  } finally {
    await rm(fixture.persist, { recursive: true, force: true });
    process.exit(code);
  }
}
process.once('SIGTERM', () => void shutdown(0));
process.once('SIGINT', () => void shutdown(0));
async function start(mode) {
  child = fork('perf/local-native-site-child.mjs', [mode, fixture.persist], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
  const current = child;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('local benchmark readiness timeout')), 60000);
    const finish = (error) => {
      clearTimeout(timer);
      current.off('message', onMessage);
      current.off('error', onError);
      current.off('exit', onExit);
      if (error) reject(error);
      else resolve();
    };
    const onMessage = (m) => {
      if (m?.kind === 'ready' && m.mode === mode) finish();
    };
    const onError = (error) => finish(error);
    const onExit = () => finish(new Error('local benchmark child exited'));
    current.on('message', onMessage);
    current.once('error', onError);
    current.once('exit', onExit);
  });
}
async function read(path, options = {}) {
  return fetch(localUrl(path), {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    ...options,
  });
}
async function warm() {
  const parity = {};
  for (const route of siteApiRoutes(fixture.eventSlug)) {
    const response = await read(route[1]);
    const body = await response.text();
    assert.equal(response.headers.get('X-Perf-Worker-Duration-Ms'), null);
    assert.equal(response.headers.get('X-Perf-Bridge-Processing-Ms'), null);
    parity[route[0]] = fingerprint(
      route,
      {
        body,
        status: response.status,
        bytes: Buffer.byteLength(body),
        contentType: response.headers.get('content-type'),
      },
      fixture,
    );
  }
  const missing = await read('/api/events/event-bbbbbbbb-2222-4444-8888-cccccccccccc');
  assert.equal(missing.status, 404);
  return parity;
}
try {
  await fixture.proxy.dispose();
  fixture.proxy = null;
  await start('bridge');
  const bridge = await warm();
  await stop();
  await start('native');
  const native = await warm();
  assert.deepEqual(native, bridge, 'same synthetic fixture responses must match');
  assert.equal((await read('/api/events', { method: 'POST' })).status, 405);
  // Native metrics must be explicit and must not pretend to measure a Node bridge.
  const diagnostic = await read('/api/events/summary', { headers: { 'X-Perf-Metrics': 'true' } });
  assert.equal(diagnostic.status, 200);
  assert.ok(diagnostic.headers.has('X-Perf-Worker-Duration-Ms'));
  assert.ok(diagnostic.headers.has('X-Perf-Db-Calls'));
  assert.equal(diagnostic.headers.get('X-Perf-Bridge-Processing-Ms'), null);
  assert.equal((await diagnostic.json()).counts.total, fixture.rows);
  await writeFile(
    readyFile,
    JSON.stringify({ eventSlug: fixture.eventSlug, rows: fixture.rows, parity: native }),
    { flag: 'wx' },
  );
  console.log('local_native_site_api_ready rows=100 parity=16');
  child.once('exit', () => void shutdown(1));
} catch (error) {
  console.error('Local native capacity launcher failed:', error.message);
  await shutdown(1);
}
