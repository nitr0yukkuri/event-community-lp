import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { rm, writeFile } from 'node:fs/promises';
import { handleWeb } from '../workers/web/index.mjs';
import { createLocalSiteBridge } from './local-site-api-bridge.mjs';
import { createLocalFixture } from './local-site-api-fixture.mjs';
import { fixtureSiteEnv } from './site-fixture-bindings.mjs';

const rows = Number(process.env.PERF_ROWS || 100);
assert.ok(Number.isInteger(rows) && rows >= 40 && rows <= 1000);
const readyFile = process.env.PERF_READY_FILE;
assert.ok(readyFile, 'PERF_READY_FILE is required');
const fixture = await createLocalFixture(rows);
let server;
let shuttingDown = false;

const workerEnv = fixtureSiteEnv(fixture.proxy.env, process.env.PERF_METRICS || '');
server = createServer(createLocalSiteBridge({ workerEnv, handleWeb }));
server.listen(8788, '127.0.0.1', async () => {
  await writeFile(readyFile, JSON.stringify({ eventSlug: fixture.eventSlug, rows }), 'utf8');
  console.log('local_site_api_ready rows=' + rows);
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    if (server?.listening) await new Promise((resolveClose) => server.close(resolveClose));
    await fixture.proxy.dispose();
  } finally {
    await rm(fixture.persist, { recursive: true, force: true });
  }
}
server.once('error', (error) => {
  console.error('Local synthetic Site API failed:', error.code);
  void shutdown().finally(() => process.exit(1));
});
process.once('SIGINT', () => void shutdown().finally(() => process.exit(0)));
process.once('SIGTERM', () => void shutdown().finally(() => process.exit(0)));
