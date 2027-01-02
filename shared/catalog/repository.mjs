import { REGION_GROUPS, TOPIC_TAGS } from './facets.mjs';
import { changeKinds } from './changes.mjs';
import { insertEvent, insertRevision } from './persistence.mjs';
import { searchTags } from './taxonomy.mjs';
import { requireCapability, evidenceKeys, validateReviewEvidence } from './review.mjs';
import { TAGS, AUDIENCES } from './taxonomy.mjs';
import {
  validateEvent,
  validSlug,
  validVersion,
  InputError,
  publicEvent,
  transitionAllowed,
  requirePublishable,
  validActorId,
  officialUrl,
  instant,
  PREFECTURES,
  assertGeography,
} from './domain.mjs';
const SELECT_PUBLIC =
  "SELECT slug,payload,category,start_at,deadline_at,support_status,published_at,published_version,first_published_at,EXISTS(SELECT 1 FROM scholarship_source_checks c JOIN events e ON e.id=c.event_id WHERE e.slug=public_events.slug AND c.revision=public_events.published_version AND (c.pending_change=1 OR c.result IN ('unavailable','not_allowed'))) AS scholarship_recheck_required,EXISTS(SELECT 1 FROM source_checks c JOIN events e ON e.id=c.event_id WHERE e.slug=public_events.slug AND c.revision=public_events.published_version AND (c.pending_event_change=1 OR c.pending_support_change=1 OR c.result IN ('unavailable','not_allowed','no_structured_data') OR c.support_result IN ('unavailable','not_allowed'))) AS event_recheck_required FROM public_events";
const primary = (db) => {
  if (!db) throw Error('EVENTS_DB missing');
  return typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
};
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const time = () => new Date().toISOString();
function checkContext(ctx) {
  if (!validActorId(ctx?.operationId) || !validActorId(ctx?.actorId))
    throw new InputError('操作情報が不正です');
}
function target(slug, version) {
  if (!validSlug(slug) || !validVersion(version))
    throw new InputError('イベントID・版番号を確認してください');
}
function mergeRevision(previous, input) {
  const merged = { ...previous, ...input };
  const programURLs = (x) => JSON.stringify((x ?? []).map((p) => [p?.id, p?.url]).sort());
  if (
    (input.url !== undefined && input.url !== previous.url) ||
    (input.support_url !== undefined && input.support_url !== previous.support_url) ||
    (Array.isArray(input.scholarship_programs) &&
      programURLs(input.scholarship_programs) !== programURLs(previous.scholarship_programs))
  )
    merged.listing_permission = input.listing_permission ?? 'unknown';
  if (input.source_checked_at === undefined) merged.source_checked_at = null;
  return validateEvent(merged);
}
async function receipt(db, ctx, expected) {
  const row = await stmt(
    db,
    'SELECT a.version,a.action,a.actor_id,e.slug FROM event_actions a JOIN events e ON e.id=a.event_id WHERE a.operation_id=?',
    ctx.operationId,
  ).first();
  if (row) {
    if (
      row.actor_id !== ctx.actorId ||
      row.action !== expected.action ||
      (expected.slug && row.slug !== expected.slug) ||
      (expected.version !== undefined && row.version !== expected.version)
    )
      throw new InputError('操作IDが別の操作に使用されています');
    if (expected.input) {
      const current = await stmt(
        db,
        'SELECT r.payload FROM event_revisions r JOIN events e ON e.id=r.event_id WHERE e.slug=? AND r.version=?',
        row.slug,
        row.version,
      ).first();
      let wanted;
      if (expected.action === 'edit') {
        const prev = await stmt(
          db,
          'SELECT r.payload FROM event_revisions r JOIN events e ON e.id=r.event_id WHERE e.slug=? AND r.version=?',
          row.slug,
          row.version - 1,
        ).first();
        wanted = mergeRevision(validateEvent(JSON.parse(prev.payload)), expected.input);
      } else wanted = validateEvent(expected.input);
      if (
        !current ||
        JSON.stringify(validateEvent(JSON.parse(current.payload))) !== JSON.stringify(wanted)
      )
        throw new InputError('操作IDが異なる入力に使用されています');
    }
  }
  return row ? { slug: row.slug, version: row.version, action: row.action, replayed: true } : null;
}
async function mutation(db, ctx, expected, fn) {
  checkContext(ctx);
  const existing = await receipt(db, ctx, expected);
  if (existing) return existing;
  try {
    return await fn();
  } catch (e) {
    const saved = await receipt(db, ctx, expected);
    if (saved) return saved;
    if (/identity conflict|UNIQUE constraint failed: event_identities/i.test(String(e)))
      throw new InputError(
        '同じ公式URL・開催日時のイベントが登録済みです。既存イベントを確認してください',
      );
    if (/publication review required/i.test(String(e)))
      throw new InputError('公開条件・確認の有効期限を確認してください');
    if (/version conflict|UNIQUE constraint failed: event_revisions.event_id/i.test(String(e)))
      throw new InputError('版が更新されました。プレビューしてやり直してください');
    throw e;
  }
}

export function catalog(db, { communityOnly = false } = {}) {
  const scope = communityOnly ? 'community_events' : 'public_events';
  const select = SELECT_PUBLIC.replaceAll('public_events', scope);
  // A community projection must not construct or expose editorial capabilities.
  const createEditorial = () => ({
    async add(input, ctx) {
      const d = primary(db);
      return mutation(d, ctx, { action: 'add', input }, async () => {
        const e = validateEvent(input),
          id = crypto.randomUUID(),
          slug = 'event-' + id,
          at = time();
        await d.batch([insertEvent(d, id, slug, at), insertRevision(d, id, 1, e, at, ctx)]);
        return { slug, version: 1, action: 'add' };
      });
    },
    async edit(slug, version, input, ctx) {
      target(slug, version);
      const d = primary(db);
      return mutation(d, ctx, { action: 'edit', slug, version: version + 1, input }, async () => {
        const row = await stmt(
          d,
          'SELECT e.id,e.head_version,r.payload FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.head_version WHERE e.slug=?',
          slug,
        ).first();
        if (!row || row.head_version !== version)
          throw new InputError('イベントが存在しないか版が更新されました');
        const previous = validateEvent(JSON.parse(row.payload));
        const e = mergeRevision(previous, input),
          next = version + 1;
        if (!validVersion(next)) throw new InputError('版番号の上限です');
        await insertRevision(d, row.id, next, e, time(), ctx).run();
        return { slug, version: next, action: 'edit' };
      });
    },
    // Trusted editorial port; caller authenticates and authorizes the reviewer.
    async confirmReview(slug, version, reviewedEvent, ctx, fieldSources) {
      target(slug, version);
      checkContext(ctx);
      requireCapability(ctx, 'catalog:review');
      const d = primary(db);
      const current = await stmt(
        d,
        'SELECT e.id,e.head_version,e.state,r.payload FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=? WHERE e.slug=?',
        version,
        slug,
      ).first();
      if (!current) throw new InputError('確認対象の版がありません');
      const e = validateEvent(JSON.parse(current.payload));
      if (JSON.stringify(validateEvent(reviewedEvent)) !== JSON.stringify(e))
        throw new InputError('プレビューと確認内容が一致しません');
      const now = Date.now(),
        at = new Date(now).toISOString(),
        expires = new Date(now + 15 * 60000).toISOString(),
        evidence = JSON.stringify(validateReviewEvidence(e, fieldSources, now));
      const prior = async () =>
        stmt(
          d,
          'SELECT event_id,version,actor_id,expires_at,evidence_json FROM review_confirmation_receipts WHERE operation_id=?',
          ctx.operationId,
        ).first();
      const replay = (row) => {
        if (
          row.event_id !== current.id ||
          row.version !== version ||
          row.actor_id !== ctx.actorId ||
          row.evidence_json !== evidence
        )
          throw new InputError('Operation ID conflict');
        return { slug, version, expiresAt: row.expires_at, replayed: true };
      };
      const existing = await prior();
      if (existing) return replay(existing);
      if (current.state !== 'REVIEW' || current.head_version !== version)
        throw new InputError('現在の確認待ち版を取得してください');
      requirePublishable(e);
      try {
        const result = await stmt(
          d,
          "INSERT INTO review_confirmation_receipts(operation_id,event_id,version,actor_id,reviewed_at,expires_at,evidence_json) SELECT ?,id,head_version,?,?,?,? FROM events WHERE id=? AND head_version=? AND state='REVIEW' RETURNING operation_id",
          ctx.operationId,
          ctx.actorId,
          at,
          expires,
          evidence,
          current.id,
          version,
        ).first();
        if (!result) throw new InputError('版が変更されました');
      } catch (error) {
        const existing = await prior();
        if (existing) return replay(existing);
        throw error;
      }
      return { slug, version, expiresAt: expires };
    },
    async action(action, slug, version, ctx) {
      target(slug, version);
      const d = primary(db);
      if (action === 'approve') requireCapability(ctx, 'catalog:approve');
      return mutation(d, ctx, { action, slug, version }, async () => {
        const row = await stmt(
          d,
          'SELECT id,state,head_version,published_version FROM events WHERE slug=?',
          slug,
        ).first();
        if (
          !row ||
          row.head_version !== version ||
          !transitionAllowed(action, row.state, row.published_version !== null)
        )
          throw new InputError('操作できない状態・版です。プレビューを確認してください');
        const at = time();
        if (action === 'approve') {
          const revision = await stmt(
            d,
            'SELECT payload FROM event_revisions WHERE event_id=? AND version=?',
            row.id,
            version,
          ).first();
          requirePublishable(validateEvent(JSON.parse(revision.payload)));
          const review = await stmt(
            d,
            'SELECT 1 AS ok FROM revision_reviews WHERE event_id=? AND version=? AND actor_id=? AND expires_at>?',
            row.id,
            version,
            ctx.actorId,
            at,
          ).first();
          if (!review) throw new InputError('全項目の確認が必要です');
        }
        const state = { approve: 'PUBLISHED', reject: 'REJECTED', unpublish: 'UNPUBLISHED' }[
          action
        ];
        const publication =
          action === 'approve'
            ? 'published_version=head_version,published_at=?,'
            : action === 'unpublish'
              ? 'published_version=NULL,published_at=NULL,'
              : '';
        const args = [
          ...(action === 'approve' ? [at] : []),
          state,
          at,
          ctx.operationId,
          ctx.actorId,
          action,
          row.id,
          version,
          row.state,
          row.published_version,
        ];
        const result = await stmt(
          d,
          'UPDATE events SET ' +
            publication +
            'state=?,updated_at=?,last_operation_id=?,last_actor_id=?,last_action=? WHERE id=? AND head_version=? AND state=? AND published_version IS ? RETURNING id',
          ...args,
        ).first();
        if (!result) throw new InputError('同時に状態が変更されました。再確認してください');
        return { slug, version, action };
      });
    },
    async emergencyUnpublish(slug, ctx) {
      if (!validSlug(slug)) throw new InputError('イベントIDが不正です');
      requireCapability(ctx, 'catalog:unpublish');
      const d = primary(db);
      return mutation(d, ctx, { action: 'unpublish', slug }, async () => {
        const row = await stmt(
          d,
          "UPDATE events SET published_version=NULL,published_at=NULL,state='UNPUBLISHED',updated_at=?,last_operation_id=?,last_actor_id=?,last_action='unpublish' WHERE slug=? AND published_version IS NOT NULL RETURNING head_version",
          time(),
          ctx.operationId,
          ctx.actorId,
          slug,
        ).first();
        if (!row) throw new InputError('公開中のイベントがありません');
        return { slug, version: row.head_version, action: 'unpublish' };
      });
    },
    async preview(slug) {
      if (!validSlug(slug)) throw new InputError('イベントIDが不正です');
      const r = await stmt(
        primary(db),
        'SELECT e.slug,e.state,e.head_version,e.published_version,r.payload FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.head_version WHERE e.slug=?',
        slug,
      ).first();
      if (!r) throw new InputError('イベントが見つかりません');
      return {
        slug: r.slug,
        state: r.state,
        version: r.head_version,
        publishedVersion: r.published_version,
        event: validateEvent(JSON.parse(r.payload)),
        requiredEvidence: evidenceKeys(validateEvent(JSON.parse(r.payload))),
      };
    },
    async reviewList({ limit = 10, offset = 0 } = {}) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 10000
      )
        throw new InputError('Invalid queue pagination');
      const r = await stmt(
        primary(db),
        "SELECT e.slug,e.head_version AS version,json_extract(r.payload,'$.name') AS name FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.head_version WHERE e.state='REVIEW' ORDER BY e.updated_at,e.slug LIMIT ? OFFSET ?",
        limit,
        offset,
      ).all();
      return r.results ?? [];
    },
    // Private operator queue; no raw fetched text or historic drafts.
    async eventObservationQueue({ limit = 20, offset = 0 } = {}) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 10000
      )
        throw new InputError('Invalid queue pagination');
      return (
        (
          await stmt(
            primary(db),
            `SELECT p.slug,p.published_version AS revision,json_extract(p.payload,'$.name') AS name,json_extract(p.payload,'$.url') AS source_url,json_extract(p.payload,'$.support_url') AS support_url,c.checked_at,c.result,c.support_result,c.pending_event_change,c.pending_support_change FROM public_events p JOIN events e ON e.slug=p.slug JOIN source_checks c ON c.event_id=e.id AND c.revision=p.published_version WHERE c.pending_event_change=1 OR c.pending_support_change=1 OR c.result IN ('unavailable','not_allowed','no_structured_data') OR c.support_result IN ('unavailable','not_allowed') ORDER BY c.checked_at,p.slug LIMIT ? OFFSET ?`,
            limit,
            offset,
          ).all()
        ).results ?? []
      );
    },
    async observationQueue({ limit = 20, offset = 0 } = {}) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 10000
      )
        throw new InputError('Invalid queue pagination');
      return (
        (
          await stmt(
            primary(db),
            `SELECT p.slug,p.published_version AS revision,json_extract(p.payload,'$.name') AS name,c.program_id,c.source_url,c.checked_at,c.result,c.content_hash,c.pending_change FROM public_events p JOIN events e ON e.slug=p.slug JOIN scholarship_source_checks c ON c.event_id=e.id AND c.revision=p.published_version WHERE c.pending_change=1 OR c.result IN ('unavailable','not_allowed') ORDER BY c.checked_at,p.slug,c.program_id LIMIT ? OFFSET ?`,
            limit,
            offset,
          ).all()
        ).results ?? []
      );
    },
    async resolveObservation(slug, revision, input, ctx) {
      target(slug, revision);
      checkContext(ctx);
      requireCapability(ctx, 'catalog:review');
      if (
        !input ||
        typeof input.program_id !== 'string' ||
        !/^[a-z0-9][a-z0-9-]{0,39}$/.test(input.program_id) ||
        typeof input.content_hash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(input.content_hash) ||
        typeof input.observed_at !== 'string' ||
        !Number.isFinite(Date.parse(input.observed_at))
      )
        throw new InputError('Invalid observation');
      const url = officialUrl(input.source_url),
        verified = instant(input.verified_at, '公式再確認日時', true).utc,
        at = time();
      if (verified < input.observed_at || Date.parse(verified) > Date.parse(at) + 60000)
        throw new InputError('再確認日時が不正です');
      const d = primary(db),
        prior = async () =>
          stmt(
            d,
            'SELECT o.*,e.slug FROM scholarship_observation_resolutions o JOIN events e ON e.id=o.event_id WHERE o.operation_id=?',
            ctx.operationId,
          ).first();
      const replay = (row) => {
        if (
          row.slug !== slug ||
          row.revision !== revision ||
          row.program_id !== input.program_id ||
          row.observed_at !== input.observed_at ||
          row.content_hash !== input.content_hash ||
          row.source_url !== url ||
          row.verified_at !== verified ||
          row.actor_id !== ctx.actorId
        )
          throw new InputError('Operation ID conflict');
        return { slug, revision, program_id: input.program_id, resolved: true, replayed: true };
      };
      const existing = await prior();
      if (existing) return replay(existing);
      try {
        const saved = await stmt(
          d,
          `INSERT INTO scholarship_observation_resolutions(operation_id,event_id,revision,program_id,observed_at,content_hash,source_url,verified_at,actor_id,resolved_at) SELECT ?,id,?,?,?,?,?,?,?,? FROM events WHERE slug=? RETURNING operation_id`,
          ctx.operationId,
          revision,
          input.program_id,
          input.observed_at,
          input.content_hash,
          url,
          verified,
          ctx.actorId,
          at,
          slug,
        ).first();
        if (!saved) throw new InputError('Event not found');
      } catch (e) {
        const old = await prior();
        if (old) return replay(old);
        if (/observation conflict/i.test(String(e)))
          throw new InputError('Observation changed; reload and verify again');
        throw e;
      }
      return { slug, revision, program_id: input.program_id, resolved: true };
    },
    async stats() {
      return await stmt(
        primary(db),
        "SELECT count(*) AS total,(SELECT count(*) FROM public_events) AS published,coalesce(sum(state='REVIEW'),0) AS review FROM events",
      ).first();
    },
  });
  const read = {
    async get(slug) {
      if (!validSlug(slug)) return null;
      const row = await stmt(primary(db), select + ' WHERE slug=?', slug).first();
      return row ? publicEvent(row) : null;
    },
    // Use one SQL snapshot of the current public revision and approved history.
    // Stop/republication starts a fresh public history; rejected and draft revisions never appear.
    async changes(slug, revision) {
      if (!validSlug(slug) || !validVersion(revision)) return [];
      const rows =
        (
          await stmt(
            primary(db),
            `SELECT r.version,r.payload,max(a.occurred_at) AS published_at FROM ${scope} p JOIN events e ON e.slug=p.slug JOIN event_revisions r ON r.event_id=e.id JOIN publication_evidence pe ON pe.event_id=r.event_id AND pe.version=r.version JOIN event_actions a ON a.event_id=r.event_id AND a.version=r.version AND a.action='approve' WHERE p.slug=? AND p.published_version=? AND r.version<=p.published_version ${communityOnly ? "AND EXISTS(SELECT 1 FROM occurrence_valid_grants g WHERE g.event_id=e.id AND g.version=r.version AND g.action IN ('grant','regrant') AND g.published_at=a.occurred_at AND g.sequence>coalesce((SELECT max(sequence) FROM community_occurrence_actions x WHERE x.event_id=e.id AND x.action='revoke'),0))" : ''} AND r.version>coalesce((SELECT max(version) FROM event_actions WHERE event_id=e.id AND action='unpublish'),0) GROUP BY r.version,r.payload ORDER BY r.version DESC LIMIT 11`,
            slug,
            revision,
          ).all()
        ).results ?? [];
      const result = [];
      for (let i = 0; i < Math.min(10, rows.length); i++) {
        const current = rows[i],
          previous = rows[i + 1];
        const kinds = changeKinds(
          previous ? JSON.parse(previous.payload) : null,
          JSON.parse(current.payload),
        );
        if (kinds.length)
          result.push({ revision: current.version, published_at: current.published_at, kinds });
      }
      return result;
    },
    async list({
      category = null,
      support = false,
      deadline = null,
      region = null,
      format = null,
      tag = null,
      topic = null,
      projectTags = null,
      audience = null,
      fee = null,
      networking = null,
      q = null,
      country = null,
      prefecture = null,
      travelSupport = null,
      lodgingSupport = null,
      vocationalEligible = null,
      startFrom = null,
      startBefore = null,
      sort = 'date',
      offset = 0,
      limit = 30,
      when = 'upcoming',
      now = Date.now(),
    } = {}) {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 100000 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 1000
      )
        throw new InputError('ページ指定が不正です');
      assertGeography({ region, prefecture, format, country });
      const parts = [],
        args = [];
      if (
        !['upcoming', 'past', 'completed', 'all', 'calendar'].includes(when) ||
        !Number.isFinite(now)
      )
        throw new InputError('期間が不正です');
      const endExpr = "coalesce(json_extract(payload,'$.end_at'),start_at)";
      if (when === 'upcoming' || when === 'calendar') {
        parts.push(endExpr + '>?');
        args.push(new Date(now).toISOString());
      }
      if (when === 'past') {
        parts.push(
          '(' +
            endExpr +
            "<=? OR json_extract(payload,'$.event_status') IN ('cancelled','completed'))",
        );
        args.push(new Date(now).toISOString());
      }
      if (when === 'completed') {
        // Match eventPhase: a passed start alone never proves an event finished.
        parts.push(
          "(json_extract(payload,'$.event_status')='completed' OR (json_extract(payload,'$.event_status')='scheduled' AND json_extract(payload,'$.end_at')<=?))",
        );
        args.push(new Date(now).toISOString());
      }
      if (deadline !== null) {
        if (deadline === 'unknown') parts.push('deadline_at IS NULL');
        else if (deadline === 'future' || deadline === 'passed') {
          parts.push(deadline === 'future' ? 'deadline_at>?' : 'deadline_at<=?');
          args.push(new Date(now).toISOString());
        } else throw new InputError('募集期限条件が不正です');
      }
      if (when === 'upcoming')
        parts.push(
          "json_extract(payload,'$.event_status') NOT IN ('cancelled','completed','postponed')",
        );
      if (category !== null) {
        if (!['conference', 'hackathon', 'meetup', 'other'].includes(category))
          throw new InputError('カテゴリが不正です');
        parts.push('category=?');
        args.push(category);
      }
      if (support) {
        if (support !== true && !['deadline_future', 'deadline_passed'].includes(support))
          throw new InputError('支援条件が不正です');
        parts.push("support_status='yes'");
        if (support === 'deadline_future') {
          parts.push(
            endExpr +
              ">? AND json_extract(payload,'$.event_status') NOT IN ('cancelled','completed','postponed')",
          );
          args.push(new Date(now).toISOString());
          if (travelSupport === null && lodgingSupport === null && vocationalEligible === null) {
            parts.push(
              "(EXISTS(SELECT 1 FROM json_each(payload,'$.scholarship_programs') p WHERE json_extract(p.value,'$.deadline_at')>?) OR (coalesce(json_array_length(payload,'$.scholarship_programs'),0)=0 AND json_extract(payload,'$.support_deadline_at')>?))",
            );
            args.push(new Date(now).toISOString(), new Date(now).toISOString());
          }
        }
        if (support === 'deadline_passed') {
          // Every listed scholarship must have a known elapsed deadline.
          // A future or missing deadline prevents claiming that all deadlines passed.
          parts.push(
            "((json_array_length(payload,'$.scholarship_programs')>0 AND NOT EXISTS(SELECT 1 FROM json_each(payload,'$.scholarship_programs') p WHERE json_extract(p.value,'$.deadline_at') IS NULL OR json_extract(p.value,'$.deadline_at')>?)) OR (coalesce(json_array_length(payload,'$.scholarship_programs'),0)=0 AND json_extract(payload,'$.support_deadline_at')<=?))",
          );
          args.push(new Date(now).toISOString(), new Date(now).toISOString());
        }
      }
      if (region === 'overseas') {
        parts.push(
          "json_extract(payload,'$.address_country') IS NOT NULL AND json_extract(payload,'$.address_country') != 'JP' AND json_extract(payload,'$.format') IN ('offline','hybrid')",
        );
      } else if (region !== null) {
        const prefectures = REGION_GROUPS[region];
        parts.push(
          "json_extract(payload,'$.address_region') IN (" +
            prefectures.map(() => '?').join(',') +
            ") AND json_extract(payload,'$.format') IN ('offline','hybrid') AND json_extract(payload,'$.address_country') = 'JP'",
        );
        args.push(...prefectures);
      }
      if (country !== null) {
        if (country !== 'JP') throw new InputError('対象国が不正です');
        parts.push("json_extract(payload,'$.address_country')=?");
        args.push(country);
      }
      if (prefecture !== null) {
        if (!PREFECTURES.includes(prefecture)) throw new InputError('都道府県が不正です');
        parts.push(
          "json_extract(payload,'$.address_region')=? AND json_extract(payload,'$.format') IN ('offline','hybrid') AND json_extract(payload,'$.address_country') = 'JP'",
        );
        args.push(prefecture);
      }
      const programConditions = [];
      for (const [key, value] of [
        ['travel_support', travelSupport],
        ['lodging_support', lodgingSupport],
        ['vocational_eligible', vocationalEligible],
      ])
        if (value !== null) {
          if (value !== true) throw new InputError('支援条件が不正です');
          programConditions.push("json_extract(p.value,'$." + key + "')='yes'");
        }
      if (programConditions.length) {
        if (support === 'deadline_future') {
          programConditions.push("json_extract(p.value,'$.deadline_at')>?");
          args.push(new Date(now).toISOString());
        }
        parts.push(
          "support_status='yes' AND EXISTS(SELECT 1 FROM json_each(payload,'$.scholarship_programs') p WHERE " +
            programConditions.join(' AND ') +
            ')',
        );
      }
      for (const [operator, value] of [
        ['>=', startFrom],
        ['<', startBefore],
      ])
        if (value !== null) {
          if (
            typeof value !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
            !Number.isFinite(Date.parse(value))
          )
            throw new InputError('開催期間が不正です');
          parts.push('start_at' + operator + '?');
          args.push(value);
        }
      if (startFrom && startBefore && startFrom >= startBefore)
        throw new InputError('開催期間が不正です');
      if (format !== null) {
        if (!['online', 'offline', 'hybrid'].includes(format))
          throw new InputError('開催形式が不正です');
        parts.push("json_extract(payload,'$.format')=?");
        args.push(format);
      }
      if (topic !== null) {
        if (!Object.hasOwn(TOPIC_TAGS, topic)) throw new InputError('技術領域が不正です');
        const tags = TOPIC_TAGS[topic];
        parts.push(
          "EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value IN (" +
            tags.map(() => '?').join(',') +
            '))',
        );
        args.push(...tags);
      }
      if (tag !== null) {
        if (!Object.hasOwn(TAGS, tag)) throw new InputError('技術タグが不正です');
        const tags = searchTags(tag);
        parts.push(
          "EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value IN (" +
            tags.map(() => '?').join(',') +
            '))',
        );
        args.push(...tags);
      }
      // Reverse project search is an MCP-only, read-only shortlist. The exact
      // reviewed tags are preferences (OR), separate from hard tag/topic filters.
      if (projectTags !== null) {
        if (
          !communityOnly ||
          country !== 'JP' ||
          when !== 'upcoming' ||
          sort !== 'date' ||
          q !== null ||
          limit > 11 ||
          offset > 190 ||
          !Array.isArray(projectTags) ||
          projectTags.length < 1 ||
          projectTags.length > 3 ||
          new Set(projectTags).size !== projectTags.length ||
          projectTags.some((x) => typeof x !== 'string' || !Object.hasOwn(TAGS, x))
        )
          throw new InputError('作品の技術タグが不正です');
        parts.push(
          "EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value IN (" +
            projectTags.map(() => '?').join(',') +
            '))',
        );
        args.push(...projectTags);
        // An application opportunity must be upcoming, not a current/past event.
        // Unknown registration/deadline status is retained for human confirmation.
        parts.push(
          "start_at>? AND coalesce(json_extract(payload,'$.registration'),'unknown')!='closed' AND (deadline_at IS NULL OR deadline_at>?)",
        );
        const at = new Date(now).toISOString();
        args.push(at, at);
      }
      if (audience !== null) {
        if (!Object.hasOwn(AUDIENCES, audience)) throw new InputError('参加対象が不正です');
        parts.push("EXISTS(SELECT 1 FROM json_each(payload,'$.audiences') WHERE value=?)");
        args.push(audience);
      }
      if (fee !== null) {
        if (!['free', 'paid'].includes(fee)) throw new InputError('費用が不正です');
        parts.push("json_extract(payload,'$.fee_kind')=?");
        args.push(fee);
      }
      if (networking !== null) {
        if (networking !== 'yes') throw new InputError('交流条件が不正です');
        parts.push("json_extract(payload,'$.networking')='yes'");
      }
      if (q !== null) {
        if (typeof q !== 'string' || q.length > 80 || !q.trim())
          throw new InputError('検索語が不正です');
        parts.push(
          "instr(lower(coalesce(json_extract(payload,'$.name'),'')||' '||coalesce(json_extract(payload,'$.description'),'')||' '||coalesce(json_extract(payload,'$.organizer'),'')),lower(?))>0",
        );
        args.push(q.trim());
      }
      if (!['date', 'new', 'deadline'].includes(sort)) throw new InputError('並び順が不正です');
      // With one requested tag, every matching row has score 1. Avoid the
      // unnecessary correlated count/sort and keep the indexed date order.
      const rankByProject = projectTags !== null && projectTags.length > 1;
      // An explicit non-null deadline filter already fixes the CASE bucket;
      // the plain indexed deadline order produces the same ties and paging.
      const rankDeadlineBucket =
        sort === 'deadline' && deadline !== 'future' && deadline !== 'passed';
      const order = rankByProject
        ? "(SELECT count(DISTINCT value) FROM json_each(payload,'$.tags') WHERE value IN (" +
          projectTags.map(() => '?').join(',') +
          ')) DESC,start_at ASC'
        : sort === 'new'
          ? 'first_published_at DESC'
          : sort === 'deadline'
            ? rankDeadlineBucket
              ? 'CASE WHEN deadline_at IS NULL OR deadline_at<=? THEN 1 ELSE 0 END, deadline_at ASC'
              : 'deadline_at ASC'
            : 'start_at ' + (when === 'upcoming' || when === 'calendar' ? 'ASC' : 'DESC');
      const where = parts.length ? ' WHERE ' + parts.join(' AND ') : '';
      if (rankByProject) args.push(...projectTags);
      else if (rankDeadlineBucket) args.push(new Date(now).toISOString());
      const r = await stmt(
        primary(db),
        select + where + ' ORDER BY ' + order + ',slug ASC LIMIT ? OFFSET ?',
        ...args,
        limit,
        offset,
      ).all();
      return (r.results ?? []).map((row) => publicEvent(row, now));
    },
    async summary(now = Date.now()) {
      const d = primary(db),
        at = new Date(now).toISOString();
      const row = await stmt(
        d,
        "SELECT count(*) AS total,coalesce(sum(category='conference'),0) AS conference,coalesce(sum(category='hackathon'),0) AS hackathon,coalesce(sum(category='meetup'),0) AS meetup,coalesce(sum(support_status='yes'),0) AS scholarship FROM " +
          scope +
          " WHERE coalesce(json_extract(payload,'$.end_at'),start_at)>? AND json_extract(payload,'$.event_status') NOT IN ('cancelled','completed','postponed')",
        at,
      ).first();
      return {
        counts: row,
        latest: await this.list({ when: 'upcoming', sort: 'date', limit: 3, now }),
      };
    },
    // Snapshot aggregates only; never treat an unreviewed or unknown value as no.
    async scholarshipReport(now = Date.now()) {
      if (!Number.isFinite(now)) throw new InputError('Invalid report time');
      const at = new Date(now).toISOString();
      const row = await stmt(
        primary(db),
        `WITH scope AS (SELECT payload,support_status FROM ${scope} WHERE json_extract(payload,'$.address_country')='JP' AND coalesce(json_extract(payload,'$.end_at'),start_at)>? AND json_extract(payload,'$.event_status') NOT IN ('cancelled','completed','postponed')), programs AS (SELECT j.value AS program FROM scope,json_each(scope.payload,'$.scholarship_programs') j)
 SELECT (SELECT count(*) FROM scope) AS events,(SELECT count(*) FROM scope WHERE support_status='yes') AS support_events,(SELECT count(*) FROM scope WHERE support_status='unknown') AS unknown_events,(SELECT count(*) FROM scope WHERE support_status='no') AS no_support_events,(SELECT count(*) FROM scope WHERE support_status='yes' AND coalesce(json_array_length(payload,'$.scholarship_programs'),0)=0) AS aggregate_only_events,(SELECT count(*) FROM programs) AS programs,(SELECT count(*) FROM programs WHERE json_extract(program,'$.travel_support')='yes') AS travel,(SELECT count(*) FROM programs WHERE json_extract(program,'$.lodging_support')='yes') AS lodging,(SELECT count(*) FROM programs WHERE json_extract(program,'$.ticket_support')='yes') AS ticket,(SELECT count(*) FROM programs WHERE json_extract(program,'$.vocational_eligible')='yes') AS vocational,(SELECT count(*) FROM programs WHERE json_extract(program,'$.travel_support')='yes' AND json_extract(program,'$.vocational_eligible')='yes') AS travel_vocational,(SELECT count(*) FROM programs WHERE json_extract(program,'$.deadline_at')>?) AS future_deadline`,
        at,
        at,
      ).first();
      return { as_of: at, ...row };
    },
    async sitemapRows() {
      const r = await stmt(
        primary(db),
        'SELECT slug,published_at FROM ' +
          scope +
          " WHERE json_extract(payload,'$.description') IS NOT NULL ORDER BY slug LIMIT 10001",
      ).all();
      if ((r.results ?? []).length > 10000) throw Error('sitemap partition required');
      return r.results ?? [];
    },
  };
  return communityOnly ? Object.freeze(read) : { ...createEditorial(), ...read };
}
