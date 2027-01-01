import { InputError, validActorId, validSlug, validVersion } from './domain.mjs';
import { requireCapability } from './review.mjs';
import { requireIndependentPublicFacts } from './independent-privacy.mjs';

const primary = (db) =>
  typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
const q = (db, sql, ...args) => db.prepare(sql).bind(...args);
export async function occurrenceStatus(db, slug, ctx) {
  requireCapability(ctx, 'catalog:review');
  if (!validSlug(slug)) throw new InputError('Invalid slug');
  const row = await q(
    primary(db),
    `SELECT e.slug,e.head_version,e.published_version,e.published_at,json_extract(r.payload,'$.url') AS published_url,r.start_at AS published_start_at,g.sequence,g.action,g.version AS grant_version,g.published_at AS grant_published_at,EXISTS(SELECT 1 FROM independent_official_attestations i WHERE i.event_id=e.id AND i.version<=e.published_version) AS independent_required,(SELECT id FROM independent_official_attestations i WHERE i.event_id=e.id AND i.version=e.published_version) AS independent_proof_id,(SELECT id FROM independent_official_valid_proofs i WHERE i.event_id=e.id AND i.version=e.published_version) AS valid_independent_proof_id,EXISTS(SELECT 1 FROM community_events p WHERE p.slug=e.slug) AS visible FROM events e LEFT JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version LEFT JOIN community_occurrence_actions g ON g.sequence=(SELECT max(sequence) FROM community_occurrence_actions WHERE event_id=e.id) WHERE e.slug=?`,
    slug,
  ).first();
  if (!row) throw new InputError('Event not found');
  return { ...row, sequence: row.sequence ?? 0, visible: Boolean(row.visible) };
}
export async function occurrenceAction(
  db,
  { action, slug, version, priorSequence, publishedAt, independentProofId = null },
  ctx,
) {
  if (!['grant', 'regrant', 'revoke'].includes(action))
    throw new InputError('Invalid occurrence action');
  requireCapability(ctx, action === 'revoke' ? 'catalog:unpublish' : 'catalog:approve');
  if (!validSlug(slug) || !validActorId(ctx.operationId) || !validActorId(ctx.actorId))
    throw new InputError('Invalid occurrence operation');
  if (independentProofId !== null && (action === 'revoke' || !validActorId(independentProofId)))
    throw new InputError('Invalid independent proof');
  if (
    action !== 'revoke' &&
    (!validVersion(version) ||
      !Number.isSafeInteger(priorSequence) ||
      priorSequence < 0 ||
      typeof publishedAt !== 'string' ||
      !Number.isFinite(Date.parse(publishedAt)))
  )
    throw new InputError('Invalid revision or sequence');
  const d = primary(db);
  const existing = () =>
    q(
      d,
      `SELECT a.*,e.slug FROM community_occurrence_actions a JOIN events e ON e.id=a.event_id WHERE a.operation_id=?`,
      ctx.operationId,
    ).first();
  const replay = (row) => {
    if (
      row.slug !== slug ||
      row.action !== action ||
      row.actor_id !== ctx.actorId ||
      row.independent_proof_id !== independentProofId ||
      (action !== 'revoke' &&
        (row.version !== version ||
          row.prior_sequence !== priorSequence ||
          row.published_at !== publishedAt))
    )
      throw new InputError('Operation ID conflict');
    return { slug, action, version: row.version, sequence: row.sequence, replayed: true };
  };
  const old = await existing();
  if (old) return replay(old);
  // Exact immutable candidate revision is rechecked before independent grant.
  // The DB guard still enforces version, publication epoch, proof and CAS.
  if (independentProofId !== null) {
    const revision = await q(
      d,
      'SELECT r.payload FROM event_revisions r JOIN events e ON e.id=r.event_id WHERE e.slug=? AND r.version=?',
      slug,
      version,
    ).first();
    if (!revision) throw new InputError('Independent revision not found');
    requireIndependentPublicFacts(JSON.parse(revision.payload));
  }
  try {
    const now = new Date().toISOString();
    const row =
      action === 'revoke'
        ? await q(
            d,
            `INSERT INTO community_occurrence_actions(operation_id,event_id,version,action,actor_id,occurred_at)
            SELECT ?,id,head_version,'revoke',?,? FROM events WHERE slug=? AND head_version>0 RETURNING sequence,version`,
            ctx.operationId,
            ctx.actorId,
            now,
            slug,
          ).first()
        : await q(
            d,
            `INSERT INTO community_occurrence_actions(operation_id,event_id,version,action,canonical_url,published_at,prior_sequence,actor_id,occurred_at,independent_proof_id)
            SELECT ?,e.id,p.published_version,?,substr(r.identity_key,1,length(r.identity_key)-length(r.start_at)-1),p.published_at,?,?,?,? FROM public_events p JOIN events e ON e.slug=p.slug
            JOIN event_revisions r ON r.event_id=e.id AND r.version=p.published_version
            WHERE e.slug=? AND e.head_version=p.published_version AND p.published_version=? AND p.published_at=? RETURNING sequence,version`,
            ctx.operationId,
            action,
            priorSequence,
            ctx.actorId,
            now,
            independentProofId,
            slug,
            version,
            publishedAt,
          ).first();
    if (!row) throw new InputError('Approved shared revision not found');
    return { slug, action, version: row.version, sequence: row.sequence };
  } catch (error) {
    const saved = await existing();
    if (saved) return replay(saved);
    if (/occurrence grant|occurrence regrant/.test(String(error)))
      throw new InputError('Occurrence state changed; review before granting');
    throw error;
  }
}
