// Parse k6 0.57 summary-export JSON. No terminal glyph/grep dependence.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { siteApiRoutes } from './site-api-routes.mjs';

const routes = siteApiRoutes('event-aaaaaaaa-1111-4444-8888-bbbbbbbbbbbb').map(([name]) => name);
export function evaluateNativeCapacity(summary) {
  const metrics = summary?.metrics;
  assert.ok(metrics && typeof metrics === 'object', 'missing k6 metrics');
  const failures = [];
  const ok = (condition, key) => {
    if (!condition) failures.push(key);
  };
  for (const vus of [20, 40]) {
    const scenario = 'load_' + vus + 'vus';
    // A 30s stage with a 1s think time can deliver about 30 iterations/VU.
    // With p99 < 1s, conservatively require at least half that many requests,
    // and corresponding coverage of all round-robin routes. Allow one extra
    // boundary request per VU in the upper bound.
    const minimum = vus * 15;
    const maximum = vus * 31;
    const routeMinimum = Math.floor(minimum / routes.length);
    let routeCount = 0;
    for (const route of routes) {
      const key = `http_req_duration{scenario:${scenario},route:${route}}`;
      const m = metrics[key];
      routeCount += Number.isSafeInteger(m?.count) ? m.count : 0;
      ok(
        Number.isSafeInteger(m?.count) &&
          m.count >= routeMinimum &&
          m.count <= maximum &&
          Number.isFinite(m.min) &&
          m.min >= 0 &&
          Number.isFinite(m['p(50)']) &&
          m['p(50)'] >= m.min &&
          Number.isFinite(m['p(95)']) &&
          m['p(95)'] >= m['p(50)'] &&
          m['p(95)'] >= 0 &&
          m['p(95)'] < 300 &&
          Number.isFinite(m['p(99)']) &&
          m['p(99)'] >= m['p(95)'] &&
          m['p(99)'] < 1000 &&
          Number.isFinite(m.max) &&
          m.max >= m['p(99)'] &&
          m.thresholds?.['p(95)<300'] === false &&
          m.thresholds?.['p(99)<1000'] === false,
        key,
      );
    }
    const key = `http_req_failed{scenario:${scenario}}`;
    const error = metrics[key];
    // For k6 Rate, passes count the true (HTTP-failed) samples.
    ok(
      Number.isSafeInteger(error?.passes) &&
        Number.isSafeInteger(error?.fails) &&
        error.passes >= 0 &&
        error.fails >= 0 &&
        routeCount >= minimum &&
        routeCount <= maximum &&
        routeCount === error.passes + error.fails &&
        Number.isFinite(error.value) &&
        error.value >= 0 &&
        error.value < 0.01 &&
        error.passes / (error.passes + error.fails) < 0.01 &&
        error.value === error.passes / (error.passes + error.fails) &&
        error.thresholds?.['rate<0.01'] === false,
      key,
    );
    const contractKey = `checks{scenario:${scenario}}`;
    const contract = metrics[contractKey];
    ok(
      Number.isSafeInteger(contract?.passes) &&
        contract.passes > 0 &&
        contract.passes === routeCount * 3 &&
        contract.fails === 0 &&
        contract.value === 1 &&
        contract.thresholds?.['rate==1'] === false,
      contractKey,
    );
  }
  return { passed: failures.length === 0, failures };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = evaluateNativeCapacity(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(result));
  if (!result.passed) process.exitCode = 1;
}
