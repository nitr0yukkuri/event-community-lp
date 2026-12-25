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

const thresholds = {
  http_req_failed: ['rate<0.01'],
  checks: ['rate==1'],
};
if (profile === 'capacity') {
  Object.assign(
    thresholds,
    Object.fromEntries(
      paths.map(([name]) => [
        'http_req_duration{route:' + name + '}',
        ['p(95)<300', 'p(99)<1000'],
      ]),
    ),
  );
}

export const options = {
  scenarios: {
    site_api:
      profile === 'smoke'
        ? {
            executor: 'shared-iterations',
            vus: 1,
            iterations: paths.length * 2,
            maxDuration: '1m',
          }
        : {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
              { duration: '30s', target: 5 },
              { duration: '45s', target: 10 },
              { duration: '45s', target: 20 },
              { duration: '1m', target: 40 },
              { duration: '15s', target: 0 },
            ],
            gracefulRampDown: '5s',
          },
  },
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
          return Array.isArray(j.events) && Number.isInteger(j.page) && typeof j.hasNext === 'boolean';
        }
        if (type === 'detail') return r.json().slug === eventSlug;
        if (type === 'html') return /<html\\b/i.test(r.body || '');
        if (type === 'rss') return /<rss\\b/i.test(r.body || '');
        if (type === 'calendar') return (r.body || '').includes('BEGIN:VCALENDAR');
        if (type === 'sitemap') return /<urlset\\b/i.test(r.body || '');
        return false;
      } catch {
        return false;
      }
    },
  });
  sleep(profile === 'capacity' ? 1 : 0.2);
}
