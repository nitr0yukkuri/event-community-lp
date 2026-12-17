import {
  listPage,
  detailPage,
  listApi,
  detailApi,
  summaryApi,
  sitemapResponse,
  naturalSearchPage,
  scholarshipReportPage,
} from '../../shared/site/catalog-web.mjs';
import { feed } from '../../shared/site/catalog-feeds.mjs';
import { memberSnapshotResponse } from '../../shared/site/member-response.mjs';
import { analyticsMarkup } from '../../shared/site/analytics.mjs';
const categoryPaths = {
  '/conferences': { category: 'conference' },
  '/hackathons': { category: 'hackathon' },
  '/meetups': { category: 'meetup' },
  '/scholarships': { support: true },
  '/events/kansai': { region: 'kansai' },
  '/events/online': { format: 'online' },
};
function responseWithAnalyticsPolicy(response, { ga4, cloudflare }) {
  const policy = response.headers.get('Content-Security-Policy');
  if (!policy) return response;
  const directives = new Map(
    policy
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const [name, ...sources] = x.split(/\s+/);
        return [name, sources];
      }),
  );
  const add = (name, sources) => {
    const allowed = new Set(
      directives.get(name) ?? (name === 'script-src' || name === 'connect-src' ? ["'self'"] : []),
    );
    for (const source of sources) allowed.add(source);
    directives.set(name, [...allowed]);
  };
  if (ga4) {
    add('script-src', ['https://www.googletagmanager.com']);
    add('connect-src', [
      'https://www.google-analytics.com',
      'https://region1.google-analytics.com',
      'https://analytics.google.com',
    ]);
    add('img-src', ['https://www.google-analytics.com', 'https://region1.google-analytics.com']);
  }
  if (cloudflare) {
    add('script-src', ['https://static.cloudflareinsights.com']);
    add('connect-src', ['https://cloudflareinsights.com']);
  }
  const headers = new Headers(response.headers);
  headers.set(
    'Content-Security-Policy',
    [...directives].map(([name, sources]) => name + ' ' + sources.join(' ')).join('; '),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
function injectAnalytics(response, env) {
  const ga4 = env.GA4_PRIVACY_ACK === 'true' && /^G-[A-Z0-9]+$/.test(env.GA4_MEASUREMENT_ID ?? '');
  const cloudflare = /^[A-Za-z0-9_-]{1,128}$/.test(env.CF_WEB_ANALYTICS_TOKEN ?? '');
  const markup = analyticsMarkup({
    ga4MeasurementId: env.GA4_MEASUREMENT_ID,
    ga4PrivacyAcknowledged: ga4,
    cloudflareAnalyticsToken: env.CF_WEB_ANALYTICS_TOKEN,
  });
  if (!markup || !(response.headers.get('content-type') ?? '').toLowerCase().includes('text/html'))
    return response;
  response = responseWithAnalyticsPolicy(response, { ga4, cloudflare });
  return new HTMLRewriter()
    .on('head', {
      element(head) {
        head.append(markup, { html: true });
      },
    })
    .transform(response);
}
const unavailable = (code = 404) =>
  new Response('Not found', {
    status: code,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
  });
export async function handleSite(request, env) {
  const u = new URL(request.url),
    path = u.pathname.replace(/\/+$/, '') || '/';
  if (path === '/events/ai' && request.method === 'POST') {
    const response = await naturalSearchPage(request, env);
    return injectAnalytics(response, env);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return unavailable(405);
  // Preserve asset handling, including static sitemap when catalog is disabled.
  const get =
    request.method === 'HEAD'
      ? new Request(request.url, { method: 'GET', headers: request.headers })
      : request;
  let response;
  if (path === '/api/members') response = await memberSnapshotResponse(env);
  else if (path === '/api/events/summary') response = await summaryApi(get, env);
  else if (path === '/api/events') response = await listApi(get, env);
  else if (path.startsWith('/api/events/'))
    response = await detailApi(get, env, path.slice('/api/events/'.length));
  else if (path === '/events') response = await listPage(get, env);
  else if (path === '/events/ai') response = await naturalSearchPage(get, env);
  else if (path === '/scholarships/report') response = await scholarshipReportPage(get, env);
  else if (Object.hasOwn(categoryPaths, path))
    response = await listPage(get, env, categoryPaths[path]);
  else if (path.startsWith('/events/'))
    response = await detailPage(get, env, path.slice('/events/'.length));
  else if (path === '/events.xml' || path === '/events.ics')
    response = await feed(get, env, path.endsWith('.ics') ? 'ics' : 'rss');
  else if (path === '/sitemap.xml')
    response = await sitemapResponse(get, env, () => env.ASSETS.fetch(get));
  else if (path.startsWith('/api/')) response = unavailable();
  else return env.ASSETS.fetch(request);
  if (request.method === 'HEAD')
    return new Response(null, { status: response.status, headers: response.headers });
  return injectAnalytics(response, env);
}
export default { fetch: handleSite };
