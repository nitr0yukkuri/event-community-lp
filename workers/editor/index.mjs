import { catalog } from '../../shared/catalog/repository.mjs';
import { occurrenceAction, occurrenceStatus } from '../../shared/catalog/occurrence-grants.mjs';
import {
  createIndependentOfficial,
  independentPolicies,
  revokeIndependentPolicy,
} from '../../shared/catalog/independent-official.mjs';
import { identityMatches } from '../../shared/catalog/identity-review.mjs';
import { discovery } from '../../shared/discovery/candidates.mjs';
import { InputError, validActorId } from '../../shared/catalog/domain.mjs';
import { NO_STORE_NOINDEX } from '../../shared/http/headers.mjs';
const headers = { ...NO_STORE_NOINDEX, 'Content-Security-Policy': "default-src 'none'" };
const response = (value, status = 200) => Response.json(value, { status, headers });
const plain = (status) => new Response(null, { status, headers });
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
async function read(req) {
  const reader = req.body?.getReader();
  if (!reader) throw new InputError('Missing body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0,
    text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) {
        void reader.cancel().catch(() => {});
        throw new RangeError('body');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError('Invalid JSON');
  }
}
async function equal(a, b) {
  const digest = async (v) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
const commands = {
  stats: [],
  reviews: ['limit', 'offset'],
  observations: ['limit', 'offset'],
  eventObservations: ['limit', 'offset'],
  preview: ['slug'],
  identityMatches: ['url', 'start'],
  occurrenceStatus: ['slug'],
  independentPolicies: [],
  addIndependentOfficial: ['event', 'policyId', 'attest', 'operationId'],
  replaceIndependentOfficial: ['slug', 'version', 'event', 'policyId', 'attest', 'operationId'],
  grantIndependentOfficial: [
    'slug',
    'version',
    'priorSequence',
    'publishedAt',
    'proofId',
    'operationId',
  ],
  regrantIndependentOfficial: [
    'slug',
    'version',
    'priorSequence',
    'publishedAt',
    'proofId',
    'operationId',
  ],
  revokeIndependentPolicy: ['policyId', 'operationId'],
  grantOccurrence: ['slug', 'version', 'priorSequence', 'publishedAt', 'operationId'],
  regrantOccurrence: ['slug', 'version', 'priorSequence', 'publishedAt', 'operationId'],
  revokeOccurrence: ['slug', 'operationId'],
  add: ['event', 'operationId'],
  edit: ['slug', 'version', 'event', 'operationId'],
  confirm: ['slug', 'version', 'event', 'sources', 'operationId'],
  approve: ['slug', 'version', 'operationId'],
  reject: ['slug', 'version', 'operationId'],
  unpublish: ['slug', 'operationId'],
  resolve: ['slug', 'version', 'observation', 'operationId'],
  candidates: ['limit'],
  failedCandidates: ['limit', 'offset'],
  promoteManual: ['id', 'version', 'event', 'operationId'],
  enqueue: ['url'],
  promote: ['id', 'version', 'itemIndex', 'event', 'operationId'],
  rejectCandidate: ['id', 'version', 'itemIndex'],
};
const mutations = new Set([
  'add',
  'edit',
  'confirm',
  'approve',
  'reject',
  'unpublish',
  'addIndependentOfficial',
  'replaceIndependentOfficial',
  'grantIndependentOfficial',
  'regrantIndependentOfficial',
  'revokeIndependentPolicy',
  'grantOccurrence',
  'regrantOccurrence',
  'revokeOccurrence',
  'resolve',
  'promote',
  'promoteManual',
]);
export async function handleEditor(req, env) {
  let expected;
  try {
    expected = new URL(env.EDITOR_ORIGIN);
  } catch {
    return plain(404);
  }
  if (
    env.EDITOR_ENABLED !== 'true' ||
    !env.EVENTS_DB ||
    expected.protocol !== 'https:' ||
    expected.origin !== env.EDITOR_ORIGIN ||
    !validActorId(env.EDITOR_ACTOR_ID) ||
    typeof env.EDITOR_TOKEN !== 'string' ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(env.EDITOR_TOKEN)
  )
    return plain(404);
  const url = new URL(req.url);
  if (url.origin !== expected.origin || url.pathname !== '/editor' || url.search) return plain(404);
  if (req.headers.has('Host') && req.headers.get('Host') !== expected.host) return plain(403);
  // CLI/service only. No browser origins, no cookies, no public UI or CORS.
  if (req.headers.has('Origin') || req.headers.has('Cookie')) return plain(403);
  if (req.method !== 'POST') return plain(405);
  const auth = req.headers.get('Authorization') ?? '';
  if (
    !/^Bearer [A-Za-z0-9_-]{43,128}$/.test(auth) ||
    !(await equal(auth.slice(7), env.EDITOR_TOKEN))
  )
    return plain(401);
  if (!env.EDITOR_RATE_LIMIT) return plain(503);
  try {
    if (!(await env.EDITOR_RATE_LIMIT.limit({ key: 'editor' })).success) return plain(429);
  } catch {
    return plain(503);
  }
  if (req.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return plain(415);
  if (Number(req.headers.get('Content-Length')) > 65536) return plain(413);
  try {
    const a = await read(req);
    if (
      !object(a) ||
      typeof a.action !== 'string' ||
      !Object.hasOwn(commands, a.action) ||
      Object.keys(a).some((k) => k !== 'action' && !commands[a.action].includes(k))
    )
      throw new InputError('Invalid command');
    if (mutations.has(a.action) && !validActorId(a.operationId))
      throw new InputError('operationId required');
    const ctx = {
      actorId: env.EDITOR_ACTOR_ID,
      operationId: a.operationId,
      capabilities: ['catalog:review', 'catalog:approve', 'catalog:unpublish'],
    };
    const c = catalog(env.EVENTS_DB);
    let value;
    switch (a.action) {
      case 'stats':
        value = await c.stats();
        break;
      case 'reviews':
        value = await c.reviewList({ limit: a.limit, offset: a.offset });
        break;
      case 'observations':
        value = await c.observationQueue({ limit: a.limit, offset: a.offset });
        break;
      case 'eventObservations':
        value = await c.eventObservationQueue({ limit: a.limit, offset: a.offset });
        break;
      case 'preview':
        value = await c.preview(a.slug);
        break;
      case 'identityMatches':
        value = await identityMatches(env.EVENTS_DB, { url: a.url, start: a.start }, ctx);
        break;
      case 'occurrenceStatus':
        value = await occurrenceStatus(env.EVENTS_DB, a.slug, ctx);
        break;
      case 'independentPolicies':
        value = await independentPolicies(env.EVENTS_DB, ctx);
        break;
      case 'addIndependentOfficial':
      case 'replaceIndependentOfficial':
        if (
          a.action === 'replaceIndependentOfficial' &&
          (a.slug === undefined || a.version === undefined)
        )
          throw new InputError('Exact replacement identity and revision required');
        value = await createIndependentOfficial(env.EVENTS_DB, a, ctx);
        break;
      case 'revokeIndependentPolicy':
        value = await revokeIndependentPolicy(env.EVENTS_DB, a.policyId, ctx);
        break;
      case 'grantIndependentOfficial':
      case 'regrantIndependentOfficial':
        if (!validActorId(a.proofId)) throw new InputError('Independent proof required');
        value = await occurrenceAction(
          env.EVENTS_DB,
          {
            action: a.action === 'grantIndependentOfficial' ? 'grant' : 'regrant',
            slug: a.slug,
            version: a.version,
            priorSequence: a.priorSequence,
            publishedAt: a.publishedAt,
            independentProofId: a.proofId,
          },
          ctx,
        );
        break;
      case 'grantOccurrence':
      case 'regrantOccurrence':
      case 'revokeOccurrence':
        value = await occurrenceAction(
          env.EVENTS_DB,
          {
            action: a.action.replace('Occurrence', ''),
            slug: a.slug,
            version: a.version,
            priorSequence: a.priorSequence,
            publishedAt: a.publishedAt,
          },
          ctx,
        );
        break;
      case 'add':
        value = await c.add(a.event, ctx);
        break;
      case 'edit':
        if (!object(a.event)) throw new InputError('Patch required');
        value = await c.edit(a.slug, a.version, a.event, ctx);
        break;
      case 'confirm':
        value = await c.confirmReview(a.slug, a.version, a.event, ctx, a.sources);
        break;
      case 'approve':
      case 'reject':
        value = await c.action(a.action, a.slug, a.version, ctx);
        break;
      case 'unpublish':
        value = await c.emergencyUnpublish(a.slug, ctx);
        break;
      case 'resolve':
        value = await c.resolveObservation(a.slug, a.version, a.observation, ctx);
        break;
      default: {
        if (env.EDITOR_DISCOVERY_ENABLED !== 'true')
          throw new InputError('Discovery editor disabled');
        const service = discovery(env.EVENTS_DB, { policy: env.SOURCE_RULES, enabled: true });
        if (a.action === 'candidates') value = await service.review(a.limit ?? 5);
        else if (a.action === 'failedCandidates')
          value = await service.failed({ limit: a.limit ?? 20, offset: a.offset ?? 0 });
        else if (a.action === 'promoteManual')
          value = await service.promoteManual(a.id, a.version, a.event, ctx);
        else if (a.action === 'enqueue') value = await service.enqueue(a.url);
        else if (a.action === 'promote')
          value = await service.promoteItem(a.id, a.version, a.itemIndex, a.event, ctx);
        else if (a.action === 'rejectCandidate')
          value = { rejected: await service.rejectItem(a.id, a.version, a.itemIndex) };
      }
    }
    const result = { ok: true, result: value };
    if (new TextEncoder().encode(JSON.stringify(result)).length > 262144)
      return response({ ok: false, error: 'Response too large; reduce page size' }, 413);
    return response(result);
  } catch (e) {
    return e instanceof RangeError
      ? plain(413)
      : e instanceof InputError
        ? response({ ok: false, error: e.message }, 400)
        : response({ ok: false, error: 'Editor operation unavailable' }, 503);
  }
}
export default { fetch: handleEditor };
