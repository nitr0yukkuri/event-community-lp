import {
  InputError,
  identityKey,
  instant,
  officialUrl,
  requirePublishable,
  validActorId,
  validSlug,
  validVersion,
  validateEvent,
} from './domain.mjs';
import { insertEvent, insertRevision } from './persistence.mjs';
import { requireCapability } from './review.mjs';

const primary = (db) =>
  typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
const now = () => new Date().toISOString();
const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const checks = ['independentlyDiscovered', 'officialFactsOnly', 'termsReviewed', 'noPersonalData'];
const policySql =
  'SELECT p.*,EXISTS(SELECT 1 FROM independent_source_policy_revocations r WHERE r.policy_id=p.id) AS revoked FROM independent_source_policies p';

export async function independentPolicies(db, ctx) {
  requireCapability(ctx, 'catalog:review');
  return (await q(primary(db), policySql + ' ORDER BY p.id LIMIT 100').all()).results ?? [];
}
function validPolicy(p, e, checked, at) {
  if (!p || p.revoked || p.method !== 'manual-official-page' || !p.reviewed_at || !p.expires_at)
    return false;
  try {
    // Both the policy URL and event origin are canonical public HTTPS URLs.
    // The config-owned source policy is not inferred from user input.
    return (
      officialUrl(p.origin + '/') === p.origin + '/' &&
      new URL(e.url).origin === p.origin &&
      officialUrl(p.terms_url) === p.terms_url &&
      p.reviewed_at <= checked &&
      checked <= at &&
      at < p.expires_at
    );
  } catch {
    return false;
  }
}
const discordReference =
  /(?:^|[^a-z0-9])(?:[a-z0-9-]+\.)*(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net|discord\.media|discordcdn\.com)(?:[^a-z0-9]|$)/i;
function validated(input) {
  if (
    !object(input.event) ||
    !object(input.attest) ||
    Object.keys(input.attest).length !== checks.length ||
    !checks.every((k) => input.attest[k] === true) ||
    !validActorId(input.policyId)
  )
    throw new InputError('Independent source and explicit review required');
  const e = requirePublishable(validateEvent(input.event));
  if (Object.keys(input.event).some((k) => !Object.hasOwn(e, k)))
    throw new InputError('Unsupported event fields');
  if (discordReference.test(JSON.stringify(e)))
    throw new InputError('Discord references are not independent official facts');
  if (identityKey(e) !== e.url + '\n' + e.start_at)
    throw new InputError('Use the canonical event URL without tracking parameters');
  // Initial scope: one independently sourced canonical event page only.
  if (
    (e.support_url && e.support_url !== e.url) ||
    e.scholarship_programs.some((p) => p.url !== e.url)
  )
    throw new InputError('All facts must be sourced from the same reviewed official page');
  return { e, checked: instant(e.source_checked_at, 'Official source checked at', true).utc };
}
export async function createIndependentOfficial(db, input, ctx) {
  requireCapability(ctx, 'catalog:review');
  if (!validActorId(ctx.actorId) || !validActorId(ctx.operationId))
    throw new InputError('Invalid operation');
  const replace = input.slug !== undefined || input.version !== undefined;
  if (
    replace &&
    (!validSlug(input.slug) || !validVersion(input.version) || !validVersion(input.version + 1))
  )
    throw new InputError('Exact existing event and revision required');
  const { e, checked } = validated(input);
  const d = primary(db);
  const receipt = async () =>
    q(
      d,
      'SELECT i.id,i.policy_id,i.checked_at,e.slug,r.version,r.payload,r.actor_id FROM independent_official_attestations i JOIN events e ON e.id=i.event_id JOIN event_revisions r ON r.event_id=i.event_id AND r.version=i.version WHERE i.acquisition_operation_id=?',
      ctx.operationId,
    ).first();
  const replay = (r) => {
    if (
      !r ||
      r.actor_id !== ctx.actorId ||
      r.policy_id !== input.policyId ||
      r.checked_at !== checked ||
      (replace ? r.slug !== input.slug || r.version !== input.version + 1 : r.version !== 1) ||
      JSON.stringify(JSON.parse(r.payload)) !== JSON.stringify(e)
    )
      throw new InputError('Independent operation ID conflict');
    return { slug: r.slug, version: r.version, proofId: r.id, replayed: true };
  };
  const old = await receipt();
  if (old) return replay(old);
  const at = now();
  const policy = await q(d, policySql + ' WHERE p.id=?', input.policyId).first();
  if (!validPolicy(policy, e, checked, at))
    throw new InputError('Approved source policy not available');
  let id, slug, version;
  if (replace) {
    const prior = await q(
      d,
      'SELECT e.id,e.slug,e.head_version,r.identity_key FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.head_version WHERE e.slug=?',
      input.slug,
    ).first();
    if (!prior || prior.head_version !== input.version || prior.identity_key !== identityKey(e))
      throw new InputError('Identity or revision changed: review the exact existing occurrence');
    id = prior.id;
    slug = prior.slug;
    version = input.version + 1;
  } else {
    id = crypto.randomUUID();
    slug = 'event-' + id;
    version = 1;
  }
  const proofId = crypto.randomUUID();
  try {
    await d.batch([
      ...(replace ? [] : [insertEvent(d, id, slug, at)]),
      insertRevision(d, id, version, e, at, ctx),
      q(
        d,
        'INSERT INTO independent_official_attestations(id,event_id,version,policy_id,source_url,acquisition_operation_id,checked_at,independent_attested) VALUES(?,?,?,?,?,?,?,1)',
        proofId,
        id,
        version,
        policy.id,
        e.url,
        ctx.operationId,
        checked,
      ),
    ]);
    return { slug, version, proofId };
  } catch (err) {
    const saved = await receipt();
    if (saved) return replay(saved);
    if (
      /identity conflict|version conflict|independent official proof invalid|UNIQUE constraint/i.test(
        String(err),
      )
    )
      throw new InputError('Independent source identity, revision or policy changed; review again');
    throw err;
  }
}

export async function revokeIndependentPolicy(db, policyId, ctx) {
  requireCapability(ctx, 'catalog:unpublish');
  if (!validActorId(policyId) || !validActorId(ctx.actorId) || !validActorId(ctx.operationId))
    throw new InputError('Invalid source policy operation');
  const d = primary(db);
  const get = () =>
    q(
      d,
      'SELECT policy_id,actor_id,operation_id FROM independent_source_policy_revocations WHERE operation_id=?',
      ctx.operationId,
    ).first();
  const replay = (r) => {
    if (r.policy_id !== policyId || r.actor_id !== ctx.actorId)
      throw new InputError('Operation ID conflict');
    return { policyId, revoked: true, replayed: true };
  };
  const old = await get();
  if (old) return replay(old);
  try {
    const result = await q(
      d,
      'INSERT INTO independent_source_policy_revocations(policy_id,revoked_at,actor_id,operation_id) SELECT id,?,?,? FROM independent_source_policies WHERE id=? ON CONFLICT(policy_id) DO NOTHING RETURNING policy_id',
      now(),
      ctx.actorId,
      ctx.operationId,
      policyId,
    ).first();
    if (!result) throw new InputError('Policy missing or already revoked; inspect current state');
    return { policyId, revoked: true };
  } catch (err) {
    const saved = await get();
    if (saved) return replay(saved);
    throw err;
  }
}
