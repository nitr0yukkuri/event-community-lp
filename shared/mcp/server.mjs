import { skillCatalog } from './skill-catalog.mjs';
import { admitTool, effectiveBudgetLimit } from './budget.mjs';
import { PILOT_MODE, pilotActive, matchesPilotToken } from './pilot.mjs';
import { createMcpHandler, McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { catalog } from '../catalog/repository.mjs';
import { siteConfigFromEnv } from '../site/seo.mjs';
import { InputError } from '../catalog/domain.mjs';
import { NO_STORE_NOINDEX } from '../http/headers.mjs';
import {
  tools,
  validateArgs,
  project,
  projectFit,
  VERSION,
  LIMITATIONS,
  PROJECT_LIMITATIONS,
} from './contract.mjs';
const headers = NO_STORE_NOINDEX;
const reply = (body, status = 200, extra = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });
const err = (id, code, message, status = 200) =>
  reply({ jsonrpc: '2.0', id, error: { code, message } }, status);
const plain = (status, extra = {}) =>
  new Response(null, { status, headers: { ...headers, ...extra } });
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
class BodyDeadlineError extends Error {}
class PilotInactiveError extends Error {}
const bodyReadLimitMs = 4000;
async function boundedBody(req, maxWaitMs = bodyReadLimitMs) {
  const reader = req.body?.getReader();
  if (!reader) throw Error('body');
  let total = 0,
    reads = 0,
    timer;
  const chunks = [];
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new BodyDeadlineError('body deadline')), maxWaitMs);
  });
  try {
    while (true) {
      const { value, done } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      total += value.byteLength;
      if (++reads > 16384 || total > 16384) throw new RangeError('body');
      chunks.push(value);
    }
  } catch (e) {
    // A deadline or oversized body must not leave an unbounded reader pending.
    void reader.cancel().catch(() => {});
    throw e;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let n = 0;
  for (const x of chunks) {
    bytes.set(x, n);
    n += x.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
async function withDeadline(fn) {
  let timer;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('timeout')), 4000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function result(value, error = false) {
  const text = JSON.stringify(value);
  const payload = {
    content: [{ type: 'text', text }],
    structuredContent: value,
    ...(error ? { isError: true } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 48000)
    return result({ error: 'response too large; reduce limit' }, true);
  return payload;
}
export async function executeTool(name, args, db, origin, mayRead = () => true) {
  const assertReadable = () => {
    if (!mayRead()) throw new PilotInactiveError('pilot inactive');
  };
  if (!tools.some((t) => t.name === name)) throw new InputError('Unknown tool');
  const opts = validateArgs(name, args);
  const c = catalog(db, { communityOnly: true });
  const limitations =
    origin === null
      ? [
          ...LIMITATIONS,
          'Private pilot: site detail links are unavailable; use official_url and official_support_url.',
        ]
      : LIMITATIONS;
  if (name === 'get_event_details') {
    assertReadable();
    const e = await c.get(opts.slug);
    assertReadable();
    if (!e || e.address_country !== 'JP') return result({ error: 'event not found' }, true);
    // History is a second SQL statement: expiration while the first query was
    // in flight must never start it.
    const changes = await c.changes(e.slug, e.revision);
    assertReadable();
    return result({ event: project(e, origin), changes, limitations });
  }
  const { page, pageSize, ...filters } = opts;
  const now = Date.now();
  assertReadable();
  const events = await c.list({ ...filters, now });
  assertReadable();
  return result({
    events: events.slice(0, pageSize).map((e) => ({
      ...project(e, origin, filters, now),
      ...(filters.projectTags ? { project_fit: projectFit(e, filters.projectTags) } : {}),
    })),
    page,
    hasNext: events.length > pageSize && page < 20,
    truncated: events.length > pageSize && page === 20,
    limitations: filters.projectTags ? [...limitations, ...PROJECT_LIMITATIONS] : limitations,
  });
}
export async function handleMcp(req, env) {
  const url = new URL(req.url);
  const site = siteConfigFromEnv(env, { defaultInvite: false });
  const pilot = env.MCP_ACCESS_MODE === PILOT_MODE;
  const anonymous = env.MCP_ACCESS_MODE === 'anonymous' && !env.MCP_PILOT_TOKEN;
  const active = () => !pilot || pilotActive(env);
  if (
    env.MCP_ENABLED !== 'true' ||
    env.MCP_RELEASE_APPROVED !== 'true' ||
    env.CATALOG_ENABLED !== 'true' ||
    !(anonymous || pilot) ||
    (pilot ? !active() || !effectiveBudgetLimit(env) : !site.indexable) ||
    !env.EVENTS_DB
  )
    return plain(404);
  let host;
  try {
    host = new URL(env.MCP_PUBLIC_ORIGIN);
    if (
      host.protocol !== 'https:' ||
      host.origin !== env.MCP_PUBLIC_ORIGIN ||
      url.origin !== host.origin
    )
      return plain(404);
  } catch {
    return plain(404);
  }
  if (req.headers.has('host') && req.headers.get('host') !== host.host) return plain(403);
  if (url.pathname !== '/mcp' || url.search) return plain(404);
  const origin = req.headers.get('Origin');
  // Native/server clients generally omit Origin; browser origins require exact opt-in.
  if (
    origin !== null &&
    !String(env.MCP_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .includes(origin)
  )
    return plain(403);
  if (pilot) {
    try {
      if (!(await matchesPilotToken(req, env.MCP_PILOT_TOKEN)))
        return plain(401, { 'WWW-Authenticate': 'Bearer realm="event-share-mcp"' });
    } catch {
      return plain(503);
    }
  }
  if (!active()) return plain(404);
  if (req.method !== 'POST') return plain(405, { Allow: 'POST' });
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return plain(415);
  if (req.headers.has('Mcp-Session-Id')) return plain(400);
  if (!env.MCP_RATE_LIMIT || !env.MCP_CLIENT_LIMIT) return plain(503);
  try {
    // The pilot has one credential: rate-limit the credential, not shared IPs.
    const ip = pilot ? 'pilot' : (req.headers.get('CF-Connecting-IP') ?? 'unknown');
    const global = await env.MCP_RATE_LIMIT.limit({ key: 'all' });
    if (!global.success) return plain(429, { 'Retry-After': '60' });
    if (!(await env.MCP_CLIENT_LIMIT.limit({ key: ip })).success)
      return plain(429, { 'Retry-After': '60' });
  } catch {
    return plain(503);
  }
  if (!active()) return plain(404);
  if (Number(req.headers.get('content-length')) > 16384) return plain(413);
  let msg;
  try {
    const waitMs = pilot
      ? Math.min(bodyReadLimitMs, Date.parse(env.MCP_PILOT_EXPIRES_AT) - Date.now())
      : bodyReadLimitMs;
    if (waitMs <= 0) return plain(404);
    msg = await boundedBody(req, waitMs);
  } catch (e) {
    if (e instanceof BodyDeadlineError) return plain(408);
    return e instanceof RangeError ? plain(413) : err(null, -32700, 'Parse error', 400);
  }
  if (!active()) return plain(404);
  if (
    !object(msg) ||
    msg.jsonrpc !== '2.0' ||
    typeof msg.method !== 'string' ||
    (msg.params !== undefined && !object(msg.params))
  )
    return err(null, -32600, 'Invalid request', 400);
  // No long-lived streams, server-initiated actions, or arbitrary methods.
  const serveSkills =
    !pilot && env.MCP_SKILLS_ENABLED === 'true' && env.MCP_SKILLS_LICENSE_APPROVED === 'true';
  if (
    ![
      'initialize',
      'server/discover',
      'ping',
      'tools/list',
      'tools/call',
      'notifications/initialized',
      'notifications/cancelled',
      ...(serveSkills ? ['skills/list', 'resources/read', 'resources/list'] : []),
    ].includes(msg.method)
  )
    return err(msg.id ?? null, -32601, 'Method not found');
  if (msg.method === 'tools/call' && !tools.some((t) => t.name === msg.params?.name))
    return err(msg.id ?? null, -32602, 'Unknown tool');
  let skills;
  try {
    if (serveSkills) skills = await skillCatalog();
  } catch {
    return plain(503);
  }
  const handler = createMcpHandler(
    () => {
      const server = new McpServer(
        { name: 'event-share-jp', version: VERSION },
        { instructions: LIMITATIONS.join(' ') },
      );
      skills?.attach(server);
      for (const t of tools)
        server.registerTool(
          t.name,
          {
            description: t.description,
            inputSchema: fromJsonSchema(t.inputSchema),
            annotations: t.annotations,
          },
          async (args) => {
            const inactive = () => result({ error: 'Private pilot inactive' }, true);
            if (!active()) return inactive();
            const admission = await admitTool(env);
            if (!active()) return inactive();
            if (admission !== 204)
              return result(
                {
                  error:
                    admission === 429
                      ? 'Daily search budget exhausted; retry after UTC midnight'
                      : 'Search budget unavailable',
                },
                true,
              );
            try {
              const toolDeadline = Date.now() + 4000;
              const response = await withDeadline(() =>
                executeTool(
                  t.name,
                  args,
                  env.EVENTS_DB,
                  pilot ? null : site.url,
                  () => active() && Date.now() < toolDeadline,
                ),
              );
              return active() ? response : inactive();
            } catch (e) {
              if (!active() || (pilot && e instanceof PilotInactiveError)) return inactive();
              return result(
                {
                  error:
                    e instanceof InputError
                      ? 'Invalid arguments'
                      : 'Catalog unavailable; retry later',
                },
                true,
              );
            }
          },
        );
      return server;
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: 16384,
      responseMode: 'json',
      keepAliveMs: 0,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    },
  );
  try {
    const response = await handler.fetch(req, { parsedBody: msg });
    if (!active()) {
      void response.body?.cancel().catch(() => {});
      return plain(404);
    }
    const h = new Headers(response.headers);
    for (const [key, value] of Object.entries(headers)) h.set(key, value);
    return new Response(response.body, { status: response.status, headers: h });
  } catch {
    return plain(503);
  }
}
