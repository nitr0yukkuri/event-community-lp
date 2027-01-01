import { discovery, candidateUrl } from '../../shared/discovery/candidates.mjs';
import { InputError } from '../../shared/catalog/domain.mjs';
import { canonicalConnpassEventUrl } from '../../shared/sources/connpass-api.mjs';
import { recordRoleHints, validateRoleHints } from '../../shared/discovery/role-hints.mjs';
import { NO_STORE_NOINDEX } from '../../shared/http/headers.mjs';
const headers = NO_STORE_NOINDEX;
const reply = (status, value, extra = {}) =>
  Response.json(value, { status, headers: { ...headers, ...extra } });
const snowflake = (s) => typeof s === 'string' && /^\d{17,22}$/.test(s);
const token = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(s);
async function equal(a, b) {
  const digest = async (s) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
async function read(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0,
    body = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > 4096) {
        void reader.cancel().catch(() => {});
        throw new RangeError('body');
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}
export async function handleCommunityShare(request, env) {
  let origin;
  try {
    origin = new URL(env.SHARE_ORIGIN);
  } catch {
    return reply(404, { error: 'not found' });
  }
  const url = new URL(request.url);
  if (
    env.SHARE_ENABLED !== 'true' ||
    env.ACK_OPERATOR_ONLY_SHARING !== 'true' ||
    !env.EVENTS_DB ||
    origin.protocol !== 'https:' ||
    origin.origin !== env.SHARE_ORIGIN ||
    url.origin !== origin.origin ||
    url.pathname !== '/share' ||
    url.search ||
    !token(env.SHARE_TOKEN) ||
    !snowflake(env.SHARE_GUILD_ID)
  )
    return reply(404, { error: 'not found' });
  if (
    request.headers.has('Origin') ||
    request.headers.has('Cookie') ||
    (request.headers.has('Host') && request.headers.get('Host') !== origin.host)
  )
    return reply(403, { error: 'forbidden' });
  if (request.method !== 'POST') return reply(405, { error: 'method' });
  const auth = request.headers.get('Authorization') ?? '';
  if (
    !auth.startsWith('Bearer ') ||
    !token(auth.slice(7)) ||
    !(await equal(auth.slice(7), env.SHARE_TOKEN))
  )
    return reply(401, { error: 'unauthorized' });
  if (!env.SHARE_RATE_LIMIT) return reply(503, { error: 'unavailable' });
  // Advisory backoff, not a reset timestamp or a success guarantee: the binding
  // uses approximate per-location windows and supports 10 or 60 second periods.
  try {
    if (!(await env.SHARE_RATE_LIMIT.limit({ key: 'bridge' })).success)
      return reply(429, { error: 'rate limited' }, { 'Retry-After': '60' });
  } catch {
    return reply(503, { error: 'unavailable' });
  }
  if (
    request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return reply(415, { error: 'content type' });
  if (Number(request.headers.get('Content-Length')) > 4096)
    return reply(413, { error: 'body too large' });
  let body;
  try {
    body = await read(request);
  } catch (e) {
    return reply(e instanceof RangeError ? 413 : 400, { error: 'invalid body' });
  }
  const allowed = String(env.SHARE_CHANNEL_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(snowflake);
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    !['channel_id,guild_id,url', 'channel_id,guild_id,hints,url'].includes(
      Object.keys(body).sort().join(','),
    ) ||
    body.guild_id !== env.SHARE_GUILD_ID ||
    !snowflake(body.channel_id) ||
    !allowed.includes(body.channel_id)
  )
    return reply(403, { error: 'forbidden' });
  let hints = [];
  if (Object.hasOwn(body, 'hints')) {
    if (env.SHARE_ROLE_HINTS_ENABLED !== 'true' || env.ACK_COMMUNITY_ROLE_HINTS !== 'true')
      return reply(403, { error: 'forbidden' });
    try {
      hints = validateRoleHints(body.hints);
    } catch {
      return reply(422, { error: 'invalid classification hints' });
    }
  }
  let canonical, connpass;
  try {
    const allowed = candidateUrl(body.url, env.SOURCE_RULES);
    connpass = canonicalConnpassEventUrl(allowed);
    canonical = connpass ?? allowed;
  } catch {
    return reply(422, { error: 'unsupported official URL' });
  }
  const db =
    typeof env.EVENTS_DB.withSession === 'function'
      ? env.EVENTS_DB.withSession('first-primary')
      : env.EVENTS_DB;
  try {
    // Connpass is handled solely by the approved, scheduled API poller:
    // enqueueing the same URL in generic discovery would block the API review import.
    const queue = () =>
      discovery(db, { policy: env.SOURCE_RULES, enabled: true }).enqueue(canonical, {
        retryFailed: true,
      });
    const addHints = () => recordRoleHints(db, canonical, hints);
    const old = await db
      .prepare('SELECT 1 AS ok FROM community_shared_urls WHERE canonical_url=?')
      .bind(canonical)
      .first();
    // A delivery retry must not reset review or override an editorial rejection.
    // Restore an expired candidate or retry a failed one after its cooldown.
    if (old) {
      if (!connpass) {
        const candidate = await queue();
        if (candidate.state === 'FAILED') return reply(503, { error: 'retry later' });
      }
      await addHints();
      return reply(200, { accepted: true, duplicate: true });
    }
    const capacity = await db
      .prepare('SELECT count(*) AS n FROM community_shared_urls')
      .bind()
      .first();
    if (capacity.n >= 10000) return reply(503, { error: 'capacity' });
    if (!connpass)
      await discovery(db, { policy: env.SOURCE_RULES, enabled: true }).enqueue(canonical);
    const result = await db
      .prepare(
        'INSERT INTO community_shared_urls(canonical_url,first_shared_at) SELECT ?,? WHERE (SELECT count(*) FROM community_shared_urls)<10000 ON CONFLICT(canonical_url) DO NOTHING',
      )
      .bind(canonical, new Date().toISOString())
      .run();
    const saved = await db
      .prepare('SELECT 1 AS ok FROM community_shared_urls WHERE canonical_url=?')
      .bind(canonical)
      .first();
    if (saved) await addHints();
    return saved
      ? reply(200, { accepted: true, duplicate: result.meta?.changes === 0 })
      : reply(503, { error: 'capacity' });
  } catch (e) {
    return reply(503, { error: 'unavailable' });
  }
}
export default { fetch: handleCommunityShare };
