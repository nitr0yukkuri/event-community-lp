import { guardCatalogRead } from '../../shared/site/catalog-release-read.mjs';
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
import { categoryFilter } from '../../shared/site/routes.mjs';
import { NO_STORE_NOINDEX } from '../../shared/http/headers.mjs';
import { memberSnapshotResponse } from '../../shared/site/member-response.mjs';
import {
  catalogReadRequest,
  finalizeCatalogResponse,
} from '../../shared/site/analytics-response.mjs';
const unavailable = (code = 404) =>
  new Response('Not found', {
    status: code,
    headers: { ...NO_STORE_NOINDEX, 'Content-Type': 'text/plain; charset=utf-8' },
  });
export async function handleSite(request, env) {
  const u = new URL(request.url),
    path = u.pathname.replace(/\/+$/, '') || '/';
  if (path === '/events/ai' && request.method === 'POST') {
    const response = await naturalSearchPage(request, env);
    return finalizeCatalogResponse(request, response, env);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return unavailable(405);
  // Preserve asset handling, including static sitemap when catalog is disabled.
  const get = catalogReadRequest(request);
  let response;
  if (path === '/api/members') response = await memberSnapshotResponse(env);
  else if (path === '/api/events/summary') response = await summaryApi(get, env);
  else if (path === '/api/events') response = await listApi(get, env);
  else if (path.startsWith('/api/events/'))
    response = await detailApi(get, env, path.slice('/api/events/'.length));
  else if (path === '/events') response = await listPage(get, env);
  else if (path === '/events/ai') response = await naturalSearchPage(get, env);
  else if (path === '/scholarships/report') response = await scholarshipReportPage(get, env);
  else if (categoryFilter(path)) response = await listPage(get, env, categoryFilter(path));
  else if (path.startsWith('/events/'))
    response = await detailPage(get, env, path.slice('/events/'.length));
  else if (path === '/events.xml' || path === '/events.ics')
    response = await feed(get, env, path.endsWith('.ics') ? 'ics' : 'rss');
  else if (path === '/sitemap.xml')
    response = await sitemapResponse(get, env, () => env.ASSETS.fetch(get));
  else if (path.startsWith('/api/')) response = unavailable();
  else return env.ASSETS.fetch(request);
  return finalizeCatalogResponse(request, response, env);
}
export default { fetch: (request, env) => guardCatalogRead(request, env, handleSite) };
