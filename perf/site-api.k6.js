import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { bridgeSample } from './bridge-sample.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';

const workerDuration = new Trend('worker_handler_duration_ms', true);
const d1Duration = new Trend('d1_duration_ms', true);
const d1Calls = new Counter('d1_calls');
const d1RowsRead = new Counter('d1_rows_read');
const d1MetadataComplete = new Rate('d1_metadata_complete');
const origin = __ENV.PERF_ORIGIN || 'http://127.0.0.1:8788';
if (origin !== 'http://127.0.0.1:8788')
  throw new Error('This synthetic API capacity test is local-only');
const mode = __ENV.PERF_MODE || 'site-api';
if (mode !== 'site-api') throw new Error('Invalid PERF_MODE');
const eventSlug = __ENV.PERF_EVENT_SLUG || '';
if (!/^event-[a-f0-9-]{36}$/i.test(eventSlug))
  throw new Error('PERF_EVENT_SLUG must come from the local synthetic fixture');
const transport = __ENV.PERF_TRANSPORT || 'bridge';
if (!['bridge', 'native'].includes(transport)) throw new Error('Invalid PERF_TRANSPORT');
const profile = __ENV.PERF_PROFILE || 'smoke';
if (!['smoke', 'capacity', 'users500'].includes(profile)) throw new Error('Invalid PERF_PROFILE');
// Ordinary capacity testing does not allocate or record any new bridge trends.
const bridgeProcessing =
  profile === 'capacity' || transport === 'native'
    ? null
    : new Trend('bridge_processing_duration_ms', true);
const bridgeBodyRead =
  profile === 'capacity' || transport === 'native'
    ? null
    : new Trend('bridge_body_read_duration_ms', true);
const bridgeResponseBytes =
  profile === 'capacity' || transport === 'native' ? null : new Trend('bridge_response_bytes');
const bridgeObserved =
  profile === 'capacity' || transport === 'native'
    ? null
    : new Counter('bridge_diagnostics_observed');
const bridgeMissing =
  profile === 'capacity' || transport === 'native'
    ? null
    : new Counter('bridge_diagnostics_missing');

const paths = siteApiRoutes(eventSlug);

const targetVUs = [5, 10, 20, 40, 80, 160];
const measuredVUs = [20, 40, 80, 160];
const testId = __ENV.PERF_TEST_ID || 'local';
const thresholds = {};
if (profile === 'smoke') {
  thresholds.http_req_failed = ['rate<0.01'];
  thresholds.checks = ['rate==1'];
}
if (profile === 'users500') {
  thresholds['http_req_failed{scenario:load_500users}'] = ['rate<0.01'];
  Object.assign(
    thresholds,
    Object.fromEntries(
      paths.map(([name]) => [
        'http_req_duration{scenario:load_500users,route:' + name + '}',
        ['p(95)<750', 'p(99)<1500'],
      ]),
    ),
  );
}
if (profile === 'capacity') {
  for (const vus of [20, 40]) {
    thresholds['http_req_failed{scenario:load_' + vus + 'vus}'] = ['rate<0.01'];
    if (transport === 'native') thresholds['checks{scenario:load_' + vus + 'vus}'] = ['rate==1'];
  }
  Object.assign(
    thresholds,
    Object.fromEntries(
      measuredVUs.flatMap((vus) =>
        paths.map(([name]) => [
          'http_req_duration{scenario:load_' + vus + 'vus,route:' + name + '}',
          ['p(95)<300', 'p(99)<1000'],
        ]),
      ),
    ),
  );
}

const scenarios =
  profile === 'smoke'
    ? {
        site_api: {
          executor: 'shared-iterations',
          vus: 1,
          iterations: paths.length * 2,
          maxDuration: '1m',
        },
      }
    : profile === 'users500'
      ? {
          load_500users: {
            executor: 'constant-vus',
            vus: 500,
            duration: '120s',
            gracefulStop: '10s',
          },
        }
      : Object.fromEntries(
          targetVUs.map((vus, index) => [
            'load_' + vus + 'vus',
            {
              executor: 'constant-vus',
              vus,
              duration: '30s',
              startTime: index * 35 + 's',
              gracefulStop: '5s',
            },
          ]),
        );

export const options = {
  scenarios,
  thresholds,
  tags: { testid: testId },
  maxRedirects: 0,
  discardResponseBodies: false,
};

export default function () {
  const [name, path, type] = paths[(__VU + __ITER - 1) % paths.length];
  const response = http.get(origin + path, {
    tags: { route: name },
    headers: profile === 'capacity' ? {} : { 'X-Perf-Metrics': 'true' },
    timeout: '5s',
    redirects: 0,
  });
  let bridge = null;
  if (profile !== 'capacity') {
    const metricTags = { route: name };
    const workerDurationMs = Number(response.headers['X-Perf-Worker-Duration-Ms']);
    const dbDuration = Number(response.headers['X-Perf-Db-Duration-Ms']);
    const dbCalls = Number(response.headers['X-Perf-Db-Calls']);
    const dbRowsRead = Number(response.headers['X-Perf-Db-Rows-Read']);
    if (Number.isFinite(workerDurationMs)) workerDuration.add(workerDurationMs, metricTags);
    if (Number.isFinite(dbDuration)) d1Duration.add(dbDuration, metricTags);
    if (Number.isFinite(dbCalls)) d1Calls.add(dbCalls, metricTags);
    if (Number.isFinite(dbRowsRead)) d1RowsRead.add(dbRowsRead, metricTags);
    if (transport === 'bridge') {
      bridge = bridgeSample(response.headers);
      bridgeObserved.add(bridge ? 1 : 0, metricTags);
      bridgeMissing.add(bridge ? 0 : 1, metricTags);
      if (bridge) {
        bridgeProcessing.add(bridge.processingMs, metricTags);
        bridgeBodyRead.add(bridge.bodyReadMs, metricTags);
        bridgeResponseBytes.add(bridge.responseBytes, metricTags);
      }
    }
    d1MetadataComplete.add(response.headers['X-Perf-Db-Metadata-Complete'] === 'true', metricTags);
  }
  check(response, {
    'HTTP 200': (r) => r.status === 200,
    'local D1 metrics present': (r) =>
      profile === 'capacity' ||
      (r.headers['X-Perf-Worker-Duration-Ms'] !== undefined &&
        r.headers['X-Perf-Db-Duration-Ms'] !== undefined &&
        r.headers['X-Perf-Db-Calls'] !== undefined &&
        r.headers['X-Perf-Db-Rows-Read'] !== undefined &&
        r.headers['X-Perf-Db-Metadata-Complete'] !== undefined &&
        (transport === 'bridge'
          ? bridge !== null
          : r.headers['X-Perf-Bridge-Processing-Ms'] === undefined)),
    'response contract': (r) => {
      try {
        if (type === 'summary') {
          const j = r.json();
          return (
            !!j.counts &&
            Array.isArray(j.latest) &&
            (transport === 'bridge' || (j.counts.total === 100 && j.latest.length === 3))
          );
        }
        if (type === 'members') {
          const j = r.json();
          return Number.isInteger(j.count) && typeof j.updatedAt === 'string' && j.stale === false;
        }
        if (type === 'list') {
          const j = r.json();
          return (
            Array.isArray(j.events) &&
            Number.isInteger(j.page) &&
            typeof j.hasNext === 'boolean' &&
            (transport === 'bridge' ||
              (j.events.every((e) => typeof e.slug === 'string') &&
                (!['no_match', 'combined'].includes(name) || j.events.length === 0)))
          );
        }
        if (type === 'detail') return r.json().slug === eventSlug;
        if (type === 'html') return (r.body || '').toLowerCase().includes('<html');
        if (type === 'rss') return (r.body || '').toLowerCase().includes('<rss');
        if (type === 'calendar') return (r.body || '').includes('BEGIN:VCALENDAR');
        if (type === 'sitemap') return (r.body || '').toLowerCase().includes('<urlset');
        return false;
      } catch {
        return false;
      }
    },
  });
  sleep(profile === 'capacity' ? 1 : profile === 'users500' ? 10 : 0.2);
}
