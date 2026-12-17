import { handleSite } from '../site/index.mjs';
import { createReadMetrics } from './metrics.mjs';

function routeName(path, method) {
  const clean = path.replace(/\/+$/, '') || '/';
  if (path === '/events/ai' && method === 'POST') return 'natural_search';
  if (clean === '/api/members') return 'members';
  if (clean === '/api/events/summary') return 'summary';
  if (clean === '/api/events') return 'list_api';
  if (clean.startsWith('/api/events/')) return 'detail_api';
  if (clean === '/events/ai') return 'natural_search';
  if (clean === '/scholarships/report') return 'scholarship_report';
  if (clean === '/events') return 'list_html';
  if (
    [
      '/conferences',
      '/hackathons',
      '/meetups',
      '/scholarships',
      '/events/kansai',
      '/events/online',
    ].includes(clean)
  )
    return 'category_list';
  if (clean === '/events.xml' || clean === '/events.ics') return 'feed';
  if (clean === '/sitemap.xml') return 'sitemap';
  if (clean.startsWith('/events/')) return 'detail_html';
  return null;
}

// Local/staging measurement adapter. Production routes remain in the Site Worker.
export async function handleWeb(request, env, log = console.log) {
  const route = routeName(new URL(request.url).pathname, request.method);
  if (!route) return handleSite(request, env);
  const start = performance.now(),
    trace = createReadMetrics();
  const binding =
    env.PERF_METRICS === 'true' && env.EVENTS_DB
      ? { ...env, EVENTS_DB: trace.wrap(env.EVENTS_DB) }
      : env;
  let response;
  try {
    response = await handleSite(request, binding);
  } catch {
    response = new Response('Unavailable', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (env.PERF_METRICS === 'true')
    try {
      log(
        JSON.stringify({
          kind: 'web_request',
          route,
          status: response.status,
          duration_ms: Math.round((performance.now() - start) * 100) / 100,
          ...trace.metrics,
        }),
      );
    } catch {}
  return response;
}
export default {
  fetch(request, env) {
    return handleWeb(request, env);
  },
};
