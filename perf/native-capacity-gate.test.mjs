import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateNativeCapacity } from './native-capacity-gate.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';
function summary() {
  const metrics = {};
  for (const vus of [20, 40]) {
    const scenario = `load_${vus}vus`;
    const count = vus === 20 ? 37 : 73;
    const total = count * 16;
    for (const [route] of siteApiRoutes('event-aaaaaaaa-1111-4444-8888-bbbbbbbbbbbb')) {
      metrics[`http_req_duration{scenario:${scenario},route:${route}}`] = {
        count,
        min: 0.1,
        'p(50)': 10,
        'p(95)': 299.9,
        'p(99)': 999.9,
        max: 1100,
        thresholds: { 'p(95)<300': false, 'p(99)<1000': false },
      };
    }
    metrics[`http_req_failed{scenario:${scenario}}`] = {
      passes: 0,
      fails: total,
      value: 0,
      thresholds: { 'rate<0.01': false },
    };
    metrics[`checks{scenario:${scenario}}`] = {
      passes: total * 3,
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
      m[key]['p(99)'] = 1;
    },
    (m) => {
      m[key]['p(50)'] = 300;
    },
    (m) => {
      m[key].max = 900;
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

test('malformed percentile, inconsistent rate and underfilled cohorts cannot pass', () => {
  const s = summary();
  for (const vus of [20, 40]) {
    const scenario = `load_${vus}vus`;
    for (const [key, trend] of Object.entries(s.metrics)) {
      if (key.startsWith(`http_req_duration{scenario:${scenario},`)) {
        trend.count = 1;
        trend['p(95)'] = 299;
        trend['p(99)'] = 1;
      }
    }
    const error = s.metrics[`http_req_failed{scenario:${scenario}}`];
    error.fails = 16;
    error.value = 0.009;
    s.metrics[`checks{scenario:${scenario}}`].passes = 48;
  }
  assert.equal(evaluateNativeCapacity(s).passed, false);
  const rate = summary();
  rate.metrics['http_req_failed{scenario:load_20vus}'].value = 0.009;
  assert.deepEqual(evaluateNativeCapacity(rate), {
    passed: false,
    failures: ['http_req_failed{scenario:load_20vus}'],
  });
  // Self-consistent but only one request per route; no latency threshold can excuse it.
  const empty = summary();
  const scenario = 'load_20vus';
  for (const [key, trend] of Object.entries(empty.metrics)) {
    if (key.startsWith(`http_req_duration{scenario:${scenario},`)) trend.count = 1;
  }
  empty.metrics[`http_req_failed{scenario:${scenario}}`].fails = 16;
  empty.metrics[`checks{scenario:${scenario}}`].passes = 48;
  assert.equal(evaluateNativeCapacity(empty).passed, false);
  // Even when all route floors are individually reached, the entire cohort must reach 300.
  const under = summary();
  for (const [key, trend] of Object.entries(under.metrics)) {
    if (key.startsWith(`http_req_duration{scenario:${scenario},`)) trend.count = 18;
  }
  under.metrics[`http_req_failed{scenario:${scenario}}`].fails = 288;
  under.metrics[`checks{scenario:${scenario}}`].passes = 864;
  assert.deepEqual(evaluateNativeCapacity(under), {
    passed: false,
    failures: [`http_req_failed{scenario:${scenario}}`],
  });
});
