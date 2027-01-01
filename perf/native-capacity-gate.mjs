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
    let routeCount = 0;
    for (const route of routes) {
      const key = `http_req_duration{scenario:${scenario},route:${route}}`;
      const m = metrics[key];
      routeCount += Number.isSafeInteger(m?.count) ? m.count : 0;
      ok(
        Number.isSafeInteger(m?.count) &&
          m.count > 0 &&
          Number.isFinite(m['p(95)']) &&
          m['p(95)'] >= 0 &&
          m['p(95)'] < 300 &&
          Number.isFinite(m['p(99)']) &&
          m['p(99)'] >= 0 &&
          m['p(99)'] < 1000 &&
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
        error.passes + error.fails > 0 &&
        routeCount === error.passes + error.fails &&
        Number.isFinite(error.value) &&
        error.value >= 0 &&
        error.value < 0.01 &&
        error.passes / (error.passes + error.fails) < 0.01 &&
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
