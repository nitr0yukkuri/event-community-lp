import http from 'k6/http';
import { check, sleep } from 'k6';

const origin = __ENV.PERF_ORIGIN || 'http://127.0.0.1:8788';
if (origin !== 'http://127.0.0.1:8788')
  throw new Error('This synthetic API capacity test is local-only');
const mode = __ENV.PERF_MODE || 'site-api';
if (mode !== 'site-api') throw new Error('Invalid PERF_MODE');
const eventSlug = __ENV.PERF_EVENT_SLUG || '';
if (!/^event-[a-f0-9-]{36}$/i.test(eventSlug))
  throw new Error('PERF_EVENT_SLUG must come from the local synthetic fixture');
const profile = __ENV.PERF_PROFILE || 'smoke';
if (!['smoke', 'capacity'].includes(profile)) throw new Error('Invalid PERF_PROFILE');

const paths = [
  ['summary', '/api/events/summary', 'summary'],
  ['members', '/api/members', 'members'],
  ['list', '/api/events', 'list'],
  ['tag', '/api/events?tag=go', 'list'],
  ['keyword', '/api/events?q=Go', 'list'],
  ['combined', '/api/events?category=conference&tag=go&support=deadline_future', 'list'],
  ['deadline', '/api/events?sort=deadline', 'list'],
  ['page', '/api/events?page=2', 'list'],
  ['no_match', '/api/events?q=not-found-synthetic', 'list'],
  ['detail_api', '/api/events/' + eventSlug, 'detail'],
  ['list_html', '/events/', 'html'],
  ['category_html', '/conferences/', 'html'],
  ['detail_html', '/events/' + eventSlug + '/', 'html'],
  ['rss', '/events.xml', 'rss'],
  ['calendar', '/events.ics', 'calendar'],
  ['sitemap', '/sitemap.xml', 'sitemap'],
];

const targetVUs = [5, 10, 20, 40, 80, 160];
const measuredVUs = [20, 40, 80, 160];
const thresholds = {
  http_req_failed: ['rate<0.01'],
};
if (profile === 'smoke') thresholds.checks = ['rate==1'];
if (profile === 'capacity') {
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
  maxRedirects: 0,
  discardResponseBodies: false,
};

export default function () {
  const [name, path, type] = paths[(__VU + __ITER - 1) % paths.length];
  const response = http.get(origin + path, {
    tags: { route: name },
    timeout: '5s',
    redirects: 0,
  });
  check(response, {
    'HTTP 200': (r) => r.status === 200,
    'response contract': (r) => {
      try {
        if (type === 'summary') {
          const j = r.json();
          return !!j.counts && Array.isArray(j.latest);
        }
        if (type === 'members') {
          const j = r.json();
          return Number.isInteger(j.count) && typeof j.updatedAt === 'string' && j.stale === false;
        }
        if (type === 'list') {
          const j = r.json();
          return (
            Array.isArray(j.events) && Number.isInteger(j.page) && typeof j.hasNext === 'boolean'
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
  sleep(profile === 'capacity' ? 1 : 0.2);
}
