import { categoryFilter } from './routes.mjs';
import { siteConfigFromEnv } from './seo.mjs';
import { headers } from './catalog/http.mjs';

// Match the Site dispatcher's path normalization. AI is a separate, disabled
// feature and is not part of this catalog-read release.
export function catalogReadClass(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  return readClassForPath(new URL(request.url).pathname);
}

function readClassForPath(value) {
  const path = value.replace(/\/+$/, '') || '/';
  if (path === '/events/ai') return null;
  if (
    [
      '/api/events/summary',
      '/events.xml',
      '/events.ics',
      '/sitemap.xml',
      '/scholarships/report',
    ].includes(path)
  )
    return 'bulk';
  if (
    path === '/api/events' ||
    path.startsWith('/api/events/') ||
    path === '/events' ||
    path.startsWith('/events/') ||
    categoryFilter(path)
  )
    return 'interactive';
  return null;
}

// Reject alternate spellings which could otherwise be interpreted differently
// by the Pages file router, the Worker dispatcher, or an edge normalization.
function catalogAlias(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const raw = new URL(request.url).pathname;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // A malformed escape must not prevent recognition of a case/slash alias.
  }
  const normalized = decoded.replace(/\/+/g, '/').toLowerCase();
  return (
    Boolean(readClassForPath(normalized)) &&
    normalized.replace(/\/+$/, '') !== raw.replace(/\/+$/, '')
  );
}

function canonicalRequest(request, env) {
  const site = siteConfigFromEnv(env);
  return site.url !== null && new URL(request.url).origin === new URL(site.url).origin;
}

function failure(request, status) {
  const message = status === 404 ? 'not found' : status === 429 ? 'rate limited' : 'unavailable';
  const json = new URL(request.url).pathname.startsWith('/api/');
  const h = headers(json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');
  if (status === 429) h['Retry-After'] = '60';
  return new Response(
    request.method === 'HEAD' ? null : json ? JSON.stringify({ error: message }) : message,
    { status, headers: h },
  );
}

// Only a canonical catalog GET/HEAD is forwarded, with an empty caller header
// set. No caller identity, cookies, credentials, or arbitrary destination.
export async function relayCatalogRead({ request, env, next }) {
  if (env.CATALOG_ENABLED !== 'true') return next();
  if (catalogAlias(request)) return failure(request, 404);
  if (!catalogReadClass(request)) return next();
  if (!canonicalRequest(request, env)) return failure(request, 404);
  if (typeof env.CATALOG_SITE?.fetch !== 'function') return failure(request, 503);
  try {
    return await env.CATALOG_SITE.fetch(
      new Request(request.url, { method: request.method, redirect: 'manual' }),
    );
  } catch {
    return failure(request, 503);
  }
}

// Runtime-level check only. The core renderer remains independently testable
// with local fixture data, not a separately exposed public route.
export async function guardCatalogRead(request, env, render) {
  const kind = catalogReadClass(request);
  if (env.CATALOG_ENABLED !== 'true') return render(request, env);
  if (catalogAlias(request)) return failure(request, 404);
  if (!kind) return render(request, env);
  if (!canonicalRequest(request, env)) return failure(request, 404);
  const limiter = kind === 'bulk' ? env.CATALOG_BULK_RATE_LIMIT : env.CATALOG_RATE_LIMIT;
  if (typeof limiter?.limit !== 'function') return failure(request, 503);
  try {
    const permit = await limiter.limit({ key: kind });
    if (permit?.success === false) return failure(request, 429);
    if (permit?.success !== true) return failure(request, 503);
  } catch {
    return failure(request, 503);
  }
  return render(request, env);
}
