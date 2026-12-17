import { siteConfigForRequest } from '../runtime-config.mjs';
import { headers } from './http.mjs';
import { catalog } from '../../catalog/repository.mjs';
import { staticSitemapRoutes } from '../seo.mjs';
import { categoryRoutes } from '../routes.mjs';
import { categoryIndex } from './markup.mjs';
import { escapeHtml as esc } from '../html.mjs';
import { pathFor } from './constants.mjs';

export async function sitemapResponse(request, env, next) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled) return next();
  const h = headers('application/xml; charset=utf-8', c.indexable);
  if (!c.indexable)
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
      { headers: h },
    );
  try {
    const db = catalog(env.EVENTS_DB, { communityOnly: true }),
      rows = await db.sitemapRows(),
      upcoming = await db.list({ limit: 1 });
    const routes = [...staticSitemapRoutes(c), ...(upcoming.length ? ['/events/'] : [])];
    for (const [path, fixed] of Object.entries(categoryRoutes)) {
      if (
        !(env.CATALOG_INDEX_CATEGORIES ?? '')
          .split(',')
          .map((x) => x.trim())
          .includes(path)
      )
        continue;
      const candidates = await db.list({ ...fixed, limit: 3 });
      if (categoryIndex(env, path, candidates)) routes.push(path);
    }
    const xml = routes
      .map((path) => '<url><loc>' + esc(new URL(path, c.url).href) + '</loc></url>')
      .concat(
        rows.map(
          (row) =>
            '<url><loc>' +
            esc(new URL(pathFor(row.slug), c.url).href) +
            '</loc><lastmod>' +
            esc(row.published_at) +
            '</lastmod></url>',
        ),
      )
      .join('');
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        xml +
        '</urlset>',
      { headers: h },
    );
  } catch {
    return new Response('Sitemap unavailable', {
      status: 503,
      headers: headers('text/plain; charset=utf-8'),
    });
  }
}
