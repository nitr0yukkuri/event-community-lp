import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { monitorEventLoopDelay, PerformanceObserver, performance } from 'node:perf_hooks';
import { handleWeb } from '../workers/web/index.mjs';
import { createLocalSiteBridge } from './local-site-api-bridge.mjs';
import { checkLocalFixture, openLocalFixture } from './local-site-api-fixture.mjs';
import {
  fixtureSiteEnv,
  LOCAL_D1_ID,
  LOCAL_PERF_ORIGIN,
  SYNTHETIC_SITE_VARS,
} from './site-fixture-bindings.mjs';

const [mode, persist] = process.argv.slice(2);
assert.ok(
  process.send && ['bridge', 'native'].includes(mode),
  'parent IPC and local mode required',
);
await checkLocalFixture(persist);
const origin = new URL(LOCAL_PERF_ORIGIN);
let proxy;
let worker;
let server;
let closing = false;
let phase;

function fromPhase(entries) {
  if (!phase) return;
  for (const entry of entries) {
    if (entry.startTime < phase.started) continue;
    phase.gcCount++;
    phase.gcMs += entry.duration;
  }
}
const delay = monitorEventLoopDelay({ resolution: 10 });
const observer = new PerformanceObserver((list) => fromPhase(list.getEntries()));

async function shutdown(exitCode = 0) {
  if (closing) return;
  closing = true;
  try {
    delay.disable();
    observer.disconnect();
    if (server?.listening) {
      server.closeAllConnections?.();
      await new Promise((done) => server.close(done));
    }
    await proxy?.dispose();
    await worker?.dispose();
  } finally {
    process.exit(exitCode);
  }
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
process.once('disconnect', () => void shutdown());

function begin() {
  assert.ok(!phase);
  delay.reset();
  delay.enable();
  observer.observe({ entryTypes: ['gc'] });
  phase = {
    started: performance.now(),
    cpu: process.cpuUsage(),
    elu: performance.eventLoopUtilization(),
    rssStartBytes: process.memoryUsage().rss,
    gcCount: 0,
    gcMs: 0,
  };
  process.send({ kind: 'phase-started' });
}
function end() {
  assert.ok(phase);
  fromPhase(observer.takeRecords());
  observer.disconnect();
  delay.disable();
  const elapsedMs = performance.now() - phase.started;
  const cpu = process.cpuUsage(phase.cpu);
  const elu = performance.eventLoopUtilization(phase.elu);
  process.send({
    kind: 'phase-ended',
    manager: {
      elapsedMs,
      cpuMs: (cpu.user + cpu.system) / 1000,
      eventLoopUtilization: elu.utilization,
      eventLoopDelayP95Ms: delay.count ? delay.percentile(95) / 1e6 : null,
      eventLoopDelayP99Ms: delay.count ? delay.percentile(99) / 1e6 : null,
      rssStartBytes: phase.rssStartBytes,
      rssEndBytes: process.memoryUsage().rss,
      gcCount: phase.gcCount,
      gcMs: phase.gcMs,
    },
  });
  phase = undefined;
}
process.on('message', (message) => {
  try {
    if (message?.kind === 'phase-start') begin();
    if (message?.kind === 'phase-end') end();
    if (message?.kind === 'shutdown') void shutdown();
  } catch (error) {
    console.error('Comparison manager IPC failed:', error.message);
    void shutdown(1);
  }
});

try {
  if (mode === 'bridge') {
    proxy = await openLocalFixture(persist);
    // Reuse the actual bridge function. Only explicit diagnostic requests activate timing.
    server = createServer(
      createLocalSiteBridge({ workerEnv: fixtureSiteEnv(proxy.env, 'true'), handleWeb }),
    );
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(Number(origin.port), origin.hostname, done);
    });
  } else {
    // Resolve the locally installed, lockfile-pinned Wrangler dependencies,
    // never install/download a new Worker runtime as part of this test.
    const req = createRequire(import.meta.url);
    const paths = [dirname(req.resolve('wrangler'))];
    const { Miniflare, convertV4MiniflareOptions } = req(req.resolve('miniflare', { paths }));
    const { build } = req(req.resolve('esbuild', { paths }));
    const result = await build({
      entryPoints: [resolve('perf/local-native-site-worker.mjs')],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      write: false,
      logLevel: 'error',
    });
    worker = new Miniflare(
      convertV4MiniflareOptions({
        host: origin.hostname,
        port: Number(origin.port),
        modules: true,
        script: result.outputFiles[0].text,
        compatibilityDate: '2026-12-10',
        // Use the identical local D1 namespace/persist directory as the seed/bridge.
        name: 'event-community-discovery',
        d1Databases: { EVENTS_DB: LOCAL_D1_ID },
        resourcePersistencePath: join(persist, 'v3'),
        bindings: { ...SYNTHETIC_SITE_VARS, PERF_NATIVE_DIAGNOSTICS: 'true' },
        telemetry: { enabled: false },
        logRequests: false,
      }),
    );
    const url = await worker.ready;
    assert.equal(url.origin, origin.origin, 'native comparison must listen on localhost only');
  }
  process.send({ kind: 'ready', mode });
} catch (error) {
  console.error('Local comparison harness could not start:', error.message);
  await shutdown(1);
}
