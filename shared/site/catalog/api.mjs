import { siteConfigForRequest } from '../runtime-config.mjs';
import { headers } from './http.mjs';
import { catalog } from '../../catalog/repository.mjs';
import { listOptions } from './query.mjs';
import { PAGE_SIZE, MEMBER_PAGE_SIZE, MEMBER_WINDOWS, MAX_PAGE } from './constants.mjs';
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
  const url = new URL(request.url);
  // Only the API accepts window. Keep normal URL validation and Web page numbering.
  const windows = url.searchParams.getAll('window');
  const window = windows.length === 1 && /^[1-9]\d*$/.test(windows[0]) ? Number(windows[0]) : null;
  if (windows.length && (window === null || window > MEMBER_WINDOWS))
    return Response.json({ error: 'invalid query' }, { status: 400, headers: h });
  url.searchParams.delete('window');
  const opts = listOptions(url);
  if (!opts) return Response.json({ error: 'invalid query' }, { status: 400, headers: h });
  const pageSize = window === null ? PAGE_SIZE : MEMBER_PAGE_SIZE;
  if (window !== null) {
    opts.offset += (window - 1) * pageSize;
    opts.limit = pageSize + 1; // Read exactly one extra row, not another query.
  }
  try {
    const rows = await catalog(env.EVENTS_DB, { communityOnly: true }).list(opts);
    const hasNext =
      rows.length > pageSize &&
      (window === null || opts.page < MAX_PAGE || window < MEMBER_WINDOWS);
    return Response.json(
      {
        events: rows.slice(0, pageSize),
        page: opts.page,
        ...(window === null ? {} : { window }),
        hasNext,
      },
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
