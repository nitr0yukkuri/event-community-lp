import { siteConfigForRequest } from '../runtime-config.mjs';
import { headers } from './http.mjs';
import { catalog } from '../../catalog/repository.mjs';
import { listOptions } from './query.mjs';
import { PAGE_SIZE } from './constants.mjs';
import { validSlug } from '../../catalog/domain.mjs';

export async function summaryApi(request, env) {
  const c = siteConfigForRequest(env, request);
  const h = headers('application/json; charset=utf-8');
  if (!c.enabled) return Response.json({ error: 'not found' }, { status: 404, headers: h });
  try {
    return Response.json(await catalog(env.EVENTS_DB, { communityOnly: true }).summary(), {
      headers: h,
    });
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
export async function listApi(request, env) {
  const c = siteConfigForRequest(env, request),
    h = headers('application/json; charset=utf-8');
  if (!c.enabled) return Response.json({ error: 'not found' }, { status: 404, headers: h });
  const opts = listOptions(new URL(request.url));
  if (!opts) return Response.json({ error: 'invalid query' }, { status: 400, headers: h });
  try {
    const rows = await catalog(env.EVENTS_DB, { communityOnly: true }).list(opts);
    return Response.json(
      { events: rows.slice(0, PAGE_SIZE), page: opts.page, hasNext: rows.length > PAGE_SIZE },
      { headers: h },
    );
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
export async function detailApi(request, env, slug) {
  const c = siteConfigForRequest(env, request),
    h = headers('application/json; charset=utf-8');
  if (!c.enabled || !validSlug(slug))
    return Response.json({ error: 'not found' }, { status: 404, headers: h });
  try {
    const db = catalog(env.EVENTS_DB, { communityOnly: true }),
      e = await db.get(slug);
    return e
      ? Response.json({ ...e, changes: await db.changes(slug, e.revision) }, { headers: h })
      : Response.json({ error: 'not found' }, { status: 404, headers: h });
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
