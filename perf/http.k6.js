import http from 'k6/http';
import { check, sleep } from 'k6';

const origin = __ENV.PERF_ORIGIN || 'http://127.0.0.1:4321';
const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(origin);
if (
  !local &&
  (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin) || __ENV.PERF_STAGING_ORIGIN !== origin)
) {
  throw new Error('Use localhost or explicitly authorized HTTPS staging origin');
}
const mode = __ENV.PERF_MODE || 'static';
if (!['static', 'catalog'].includes(mode)) throw new Error('Invalid PERF_MODE');
const profile = __ENV.PERF_PROFILE || 'smoke';
if (!['smoke', 'load'].includes(profile)) throw new Error('Invalid PERF_PROFILE');
const paths =
  mode === 'static'
    ? [
        ['home', '/', 'html'],
        ['guide', '/guides/find-tech-events/', 'html'],
        ['robots', '/robots.txt', 'text'],
      ]
    : [
        ['summary', '/api/events/summary', 'summary'],
        ['list', '/api/events', 'list'],
        ['tag', '/api/events?tag=go', 'list'],
        ['keyword', '/api/events?q=Go', 'list'],
        ['combined', '/api/events?category=conference&tag=go&support=deadline_future', 'list'],
        ['deadline', '/api/events?sort=deadline', 'list'],
        ['page', '/api/events?page=10', 'list'],
        ['html', '/events/', 'html'],
      ];
export const options = {
  scenarios: {
    baseline:
      profile === 'smoke'
        ? { executor: 'shared-iterations', vus: 1, iterations: paths.length * 2, maxDuration: '1m' }
        : {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
              { duration: '30s', target: 5 },
              { duration: '1m', target: 5 },
              { duration: '30s', target: 10 },
              { duration: '1m', target: 10 },
              { duration: '30s', target: 0 },
            ],
          },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate==1'],
    ...Object.fromEntries(
      paths.map(([name]) => ['http_req_duration{route:' + name + '}', ['p(95)<300', 'p(99)<1000']]),
    ),
  },
  maxRedirects: 0,
  discardResponseBodies: false,
};
export default function () {
  const [name, path, type] = paths[__ITER % paths.length];
  const r = http.get(origin + path, { tags: { route: name, name }, timeout: '5s', redirects: 0 });
  check(r, {
    'HTTP 200': (x) => x.status === 200,
    'response contract': (x) => {
      if (type === 'html')
        return /<html\b/i.test(x.body || '') && /技術イベント|イベント共有鯖/.test(x.body);
      if (type === 'text') return /User-agent:/i.test(x.body || '');
      try {
        const j = x.json();
        return type === 'summary'
          ? !!j.counts && Array.isArray(j.latest)
          : Array.isArray(j.events) && Number.isInteger(j.page) && typeof j.hasNext === 'boolean';
      } catch {
        return false;
      }
    },
  });
  sleep(0.2);
}
