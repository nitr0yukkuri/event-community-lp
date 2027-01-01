import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateNativeCapacity } from './native-capacity-gate.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';
function summary() {
  const metrics = {};
  for (const vus of [20, 40]) {
    const scenario = `load_${vus}vus`;
    for (const [route] of siteApiRoutes('event-aaaaaaaa-1111-4444-8888-bbbbbbbbbbbb')) {
      metrics[`http_req_duration{scenario:${scenario},route:${route}}`] = {
        count: 40,
        'p(95)': 299.9,
        'p(99)': 999.9,
        thresholds: { 'p(95)<300': false, 'p(99)<1000': false },
      };
    }
    metrics[`http_req_failed{scenario:${scenario}}`] = {
      passes: 0,
      fails: 640,
      value: 0,
      thresholds: { 'rate<0.01': false },
    };
    metrics[`checks{scenario:${scenario}}`] = {
      passes: 1920,
      fails: 0,
      value: 1,
      thresholds: { 'rate==1': false },
    };
  }
  return { metrics };
}
test('all baseline scenario/route metrics are mandatory and thresholds are strict', () => {
  const key = 'http_req_duration{scenario:load_40vus,route:summary}';
  assert.deepEqual(evaluateNativeCapacity(summary()), { passed: true, failures: [] });
  for (const change of [
    (m) => delete m[key],
    (m) => {
      m[key].count = 0;
    },
    (m) => {
      m[key]['p(95)'] = 300;
    },
    (m) => {
      m[key]['p(99)'] = 1000;
    },
    (m) => {
      m[key].thresholds['p(99)<1000'] = true;
    },
    (m) => {
      delete m[key].thresholds;
    },
    (m) => {
      m[key]['p(95)'] = null;
    },
  ]) {
    const s = summary();
    change(s.metrics);
    const result = evaluateNativeCapacity(s);
    assert.equal(result.passed, false);
    assert.ok(result.failures.includes(key));
  }
});
test('HTTP failure/contract thresholds fail closed and unmeasured stress is separate', () => {
  const s = summary();
  s.metrics['http_req_duration{scenario:load_160vus,route:list}'] = {
    'p(95)': 5000,
    thresholds: { 'p(95)<300': true },
  };
  assert.equal(evaluateNativeCapacity(s).passed, true);
  const key = 'http_req_failed{scenario:load_20vus}';
  s.metrics[key] = { passes: 1, fails: 99, value: 0.01, thresholds: { 'rate<0.01': false } };
  const contractKey = 'checks{scenario:load_40vus}';
  s.metrics[contractKey].fails = 1;
  assert.deepEqual(evaluateNativeCapacity(s), { passed: false, failures: [key, contractKey] });
  const omitted = summary();
  omitted.metrics['http_req_duration{scenario:load_20vus,route:list}'].count = 39;
  assert.equal(evaluateNativeCapacity(omitted).passed, false);
});
