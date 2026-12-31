import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createLocalFixture } from './local-site-api-fixture.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';
import {
  checkResponse,
  comparisonBudget,
  comparisonPlan,
  diagnosticMetrics,
  fingerprint,
  localUrl,
  trend,
} from './native-site-comparison-contract.mjs';

const output = resolve(process.env.PERF_NATIVE_REPORT || 'native-site-comparison.json');
assert.ok(output.endsWith('.json'), 'choose a .json diagnostic report path');
const markdown = output.replace(/\.json$/, '.md');
const gitHead = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};
const pkgVersion = async (path) => {
  try {
    return JSON.parse(await readFile(path, 'utf8')).version;
  } catch {
    return null;
  }
};
const report = {
  schema: 1,
  generatedAt: new Date().toISOString(),
  gitHead: gitHead(),
  node: process.version,
  wrangler: await pkgVersion('node_modules/wrangler/package.json'),
  miniflare: await pkgVersion('node_modules/miniflare/package.json'),
  environment: process.platform,
  plan: comparisonPlan,
  scope: 'local synthetic diagnostic; no production capacity guarantee; no latency thresholds',
  status: 'running',
  rounds: [],
  diagnostics: {},
};
let fixture;
let activeChild;
let used = 0;
let cap = 0;
const baseline = new Map();
const delay = monitorEventLoopDelay({ resolution: 10 });
let physics = null;
if (process.platform === 'linux') {
  try {
    physics = {
      ticks: Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' })),
      page: Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' })),
    };
    if (!(physics.ticks > 0 && physics.page > 0)) physics = null;
  } catch {}
}

// Only collect the current harness and its descendants, not unrelated process data.
function processSnapshot(rootPid) {
  if (!physics) return null;
  try {
    const rows = [];
    for (const pid of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
      try {
        const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
        const rest = stat.slice(stat.lastIndexOf(')') + 2).split(/ +/);
        rows.push({
          pid: Number(pid),
          ppid: Number(rest[1]),
          workerd: stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')) === 'workerd',
          ticks: Number(rest[11]) + Number(rest[12]),
          rssBytes: Number(rest[21]) * physics.page,
        });
      } catch {}
    }
    const children = new Set([rootPid]);
    for (let n = 0; n < rows.length; n++) {
      const size = children.size;
      for (const row of rows) if (children.has(row.ppid)) children.add(row.pid);
      if (children.size === size) break;
    }
    return rows.filter((row) => children.has(row.pid));
  } catch {
    return null;
  }
}
function processUsage(before, after, rootPid, elapsed) {
  if (!before || !after || !physics) return null;
  const initial = new Map(before.map((row) => [row.pid, row]));
  const result = [];
  for (const row of after) {
    const prev = initial.get(row.pid);
    if (!prev) continue;
    if (row.pid !== rootPid && !row.workerd) continue;
    const cpuMs = ((row.ticks - prev.ticks) * 1000) / physics.ticks;
    if (!Number.isFinite(cpuMs) || cpuMs < 0) continue;
    result.push({
      role: row.pid === rootPid ? 'node-harness' : 'workerd',
      cpuMs,
      averageCpuCores: cpuMs / elapsed,
      rssStartBytes: prev.rssBytes,
      rssEndBytes: row.rssBytes,
    });
  }
  return result.length ? result : null;
}

function request(agent, route, diagnostic = false) {
  const url = localUrl(route[1]);
  assert.ok(++used <= cap, 'comparison request budget exceeded');
  const start = performance.now();
  return new Promise((resolveRequest) => {
    let done = false;
    let timer;
    let status = 0;
    let headers;
    let ttfb = null;
    let socketWait = null;
    let bytes = 0;
    const chunks = [];
    function finish(error = null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const body = Buffer.concat(chunks).toString('utf8');
      resolveRequest({
        route: route[0],
        totalMs: performance.now() - start,
        ttfbMs: ttfb,
        socketWaitMs: socketWait,
        status,
        error,
        bytes,
        headers,
        body,
        contentType: headers?.['content-type'] ?? '',
        contract: !error && checkResponse(route, body, status, fixture),
      });
    }
    const req = http.get(
      url,
      {
        agent,
        headers: { accept: '*/*', ...(diagnostic ? { 'X-Perf-Metrics': 'true' } : {}) },
      },
      (res) => {
        status = res.statusCode ?? 0;
        headers = res.headers;
        ttfb = performance.now() - start;
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            finish('response_too_large');
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish());
        res.on('error', (error) => finish(error.code ?? 'response_error'));
      },
    );
    req.on('socket', () => {
      socketWait = performance.now() - start;
    });
    req.on('error', (error) => finish(error.code ?? 'request_error'));
    timer = setTimeout(() => {
      finish('timeout');
      req.destroy();
    }, comparisonPlan.timeoutMs);
  });
}
function waitMessage(child, kind, send = undefined, timeout = 60000) {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => {
      clean();
      fail(new Error('comparison child did not report ' + kind));
    }, timeout);
    const clean = () => {
      clearTimeout(timer);
      child.off('message', message);
      child.off('exit', exited);
      child.off('error', errored);
    };
    const message = (value) => {
      if (value?.kind !== kind) return;
      clean();
      ok(value);
    };
    const exited = () => {
      clean();
      fail(new Error('local comparison harness exited before ' + kind));
    };
    const errored = (error) => {
      clean();
      fail(error);
    };
    child.on('message', message);
    child.once('exit', exited);
    child.once('error', errored);
    if (send)
      child.send({ kind: send }, (error) => {
        if (error) errored(error);
      });
  });
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((done) => child.once('exit', done));
  if (child.connected) child.send({ kind: 'shutdown' }, () => {});
  else child.kill('SIGTERM');
  await Promise.race([exited, sleep(10000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([exited, sleep(2000, undefined, { ref: false })]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000, undefined, { ref: false })]);
  }
  assert.ok(
    child.exitCode !== null || child.signalCode !== null,
    'local fixture user did not stop; abort next round',
  );
}
function fingerprintEqual(route, value) {
  const current = fingerprint(route, value, fixture);
  const previous = baseline.get(route[0]);
  if (!previous) baseline.set(route[0], current);
  else assert.deepEqual(current, previous, 'same fixture response mismatch: ' + route[0]);
  return current;
}
function summarize(rows) {
  // Transport failures stay in the timed request population. Contract violations
  // on HTTP 200 are surfaced separately from the diagnostic latency findings.
  const errors = rows.filter((row) => !row.contract);
  const statusCounts = {};
  for (const row of rows) {
    const key = row.error ?? String(row.status);
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
  }
  return {
    requests: rows.length,
    httpFailures: rows.filter((row) => row.error || row.status !== 200).length,
    contractFailures: errors.length,
    statusCounts,
    durationMs: trend(rows.map((row) => row.totalMs)),
    ttfbMs: trend(rows.map((row) => row.ttfbMs)),
    socketWaitMs: trend(rows.map((row) => row.socketWaitMs)),
    // Bytes refer only to successful complete responses.
    responseBytes: trend(rows.filter((row) => row.contract).map((row) => row.bytes)),
  };
}
async function stage(child, agent, routes, vus) {
  await waitMessage(child, 'phase-started', 'phase-start', 10000);
  delay.enable();
  delay.reset();
  const initial = processSnapshot(child.pid);
  const start = performance.now();
  const cpu = process.cpuUsage();
  const rows = (
    await Promise.all(
      Array.from({ length: vus }, (_, v) =>
        (async () => {
          const out = [];
          for (let i = 0; i < comparisonPlan.iterationsPerVU; i++) {
            const route = routes[(v + i) % routes.length];
            const row = await request(agent, route);
            if (
              row.status === 200 &&
              !row.error &&
              row.contract &&
              row.bytes !== baseline.get(route[0])?.bytes
            )
              row.contract = false;
            // Don't retain full response bodies in load results.
            const { body: _body, headers: _headers, ...rest } = row;
            out.push(rest);
            if (i + 1 < comparisonPlan.iterationsPerVU) await sleep(comparisonPlan.thinkMs);
          }
          return out;
        })(),
      ),
    )
  ).flat();
  const elapsedMs = performance.now() - start;
  const delta = process.cpuUsage(cpu);
  delay.disable();
  const ending = processSnapshot(child.pid);
  const childResult = await waitMessage(child, 'phase-ended', 'phase-end', 10000);
  const perRoute = Object.fromEntries(
    routes.map((route) => [route[0], summarize(rows.filter((row) => row.route === route[0]))]),
  );
  return {
    vus,
    elapsedMs,
    ...summarize(rows),
    perRoute,
    // Manager event-loop diagnostics describe the Node manager/bridge only,
    // not the native Worker's runtime event loop or a production CPU budget.
    manager: childResult.manager,
    driver: {
      cpuMs: (delta.user + delta.system) / 1000,
      eventLoopDelayP99Ms: delay.count ? delay.percentile(99) / 1e6 : null,
    },
    processes: processUsage(initial, ending, child.pid, elapsedMs),
  };
}
function ms(n) {
  return Number.isFinite(n) ? n.toFixed(1) : '—';
}
function markdownReport() {
  const lines = [
    '# Local native Site comparison (synthetic diagnostic)',
    '',
    'ABBA compares the same locally seeded D1 fixture using the legacy Node bridge and the native Workerd Site Worker. This is not a production load test or a latency gate.',
    '',
    '|Round|Path|VU|Requests|HTTP failures|p50 ms|p95 ms|p99 ms|',
    '|---|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const round of report.rounds)
    for (const s of round.stages) {
      lines.push(
        `|${round.number}|${round.mode}|${s.vus}|${s.requests}|${s.httpFailures}|${ms(s.durationMs.p50)}|${ms(s.durationMs.p95)}|${ms(s.durationMs.p99)}|`,
      );
    }
  lines.push(
    '',
    `Request budget: ${used}/${cap} (including warmup and isolated diagnostic probes).`,
    '',
    'JSON artifact contains per-route status/latency/bytes, warm response fingerprint parity, isolated D1 metadata (possibly partial), Node manager/client loop/CPU/GC and available local Linux process metrics.',
    'D1 reported meta.duration is not total proxy/queue wall time. These small repeated samples are for comparison, not a stable production bound or proof of 500-user capacity.',
    'No 500-VU test is added. Existing capacity CI/gates are unchanged.',
    `Result: ${report.status}`,
  );
  return lines.join('\n') + '\n';
}
async function save() {
  report.requestsUsed = used;
  report.requestBudget = cap;
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  await writeFile(markdown, markdownReport());
}

try {
  fixture = await createLocalFixture(comparisonPlan.rows);
  // Seed once and close its workerd proxy before either comparison harness opens it.
  await fixture.proxy.dispose();
  fixture.proxy = null;
  const routes = siteApiRoutes(fixture.eventSlug);
  cap = comparisonBudget(fixture.eventSlug);
  assert.ok(cap <= 1000);
  let unexpectedContract = false;
  for (const [index, mode] of comparisonPlan.order.entries()) {
    activeChild = fork('perf/local-native-site-child.mjs', [mode, fixture.persist], {
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    const round = { number: index + 1, mode, parity: {}, stages: [] };
    report.rounds.push(round);
    const agent = new http.Agent({
      keepAlive: true,
      maxSockets: comparisonPlan.maxSockets,
      maxFreeSockets: comparisonPlan.maxSockets,
    });
    try {
      await waitMessage(activeChild, 'ready');
      for (const route of routes)
        round.parity[route[0]] = fingerprintEqual(route, await request(agent, route));
      // Measure only one isolated read per route/mode, outside timed stages.
      if (!Object.hasOwn(report.diagnostics, mode)) {
        report.diagnostics[mode] = {};
        for (const route of routes) {
          const value = await request(agent, route, true);
          fingerprintEqual(route, value);
          const metrics = diagnosticMetrics(value.headers);
          assert.ok(
            metrics.workerMs !== null &&
              metrics.dbCalls !== null &&
              metrics.dbMetadataComplete !== null,
            'isolated D1 diagnostic missing: ' + route[0],
          );
          if (mode === 'bridge')
            assert.ok(
              metrics.bridgeMs !== null && metrics.bodyReadMs !== null,
              'bridge diagnostic missing',
            );
          report.diagnostics[mode][route[0]] = metrics;
        }
      }
      for (const vus of comparisonPlan.stages) {
        await sleep(300);
        const result = await stage(activeChild, agent, routes, vus);
        round.stages.push(result);
        unexpectedContract ||= result.contractFailures !== result.httpFailures;
        console.log(
          JSON.stringify({
            mode,
            round: round.number,
            vus,
            requests: result.requests,
            httpFailures: result.httpFailures,
            p95Ms: result.durationMs.p95,
            p99Ms: result.durationMs.p99,
          }),
        );
        await save();
      }
    } finally {
      agent.destroy();
      await stop(activeChild);
      activeChild = undefined;
    }
  }
  assert.equal(used, cap);
  report.status = unexpectedContract ? 'response-contract-mismatch' : 'completed';
  // New performance numbers and HTTP capacity misses are observations, not
  // gates. A malformed successful response or invalid warmup is a test defect.
  if (unexpectedContract) process.exitCode = 1;
} catch (error) {
  report.status = 'invalid-comparison';
  report.error = String(error.message).slice(0, 300);
  console.error('Native comparison was not valid:', report.error);
  process.exitCode = 1;
} finally {
  delay.disable();
  try {
    if (activeChild) await stop(activeChild);
    await fixture?.proxy?.dispose();
    if (fixture) await rm(fixture.persist, { recursive: true, force: true });
  } finally {
    await save();
  }
}
