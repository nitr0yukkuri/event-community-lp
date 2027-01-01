import {
  officialUrl,
  InputError,
  validateEvent,
  identityKey,
  validActorId,
} from '../catalog/domain.mjs';
import { requireCapability } from '../catalog/review.mjs';
import { allowedSource } from '../sources/official.mjs';
import { canonicalConnpassEventUrl } from '../sources/connpass-api.mjs';
import { roleHintSuggestions } from './role-hints.mjs';
const MAX_ATTEMPTS = 3,
  TTL = 7 * 86400000,
  LEASE = 120000;
const iso = (n) => new Date(n).toISOString();
const dbSession = (db) =>
  typeof db?.withSession === 'function' ? db.withSession('first-primary') : db;
const q = (d, sql, ...args) => d.prepare(sql).bind(...args);
function validateProviderQuota(provider, intervalMs, dailyLimit) {
  if (
    typeof provider !== 'string' ||
    !/^[a-z][a-z0-9-]{0,31}$/.test(provider) ||
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 1000 ||
    !Number.isSafeInteger(dailyLimit) ||
    dailyLimit < 1 ||
    dailyLimit > 100
  )
    throw new InputError('invalid provider quota');
}
const MANUAL_ITEM_INDEX = -1;
const promotionDigest = async (event) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(event))),
    ),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
async function promotionReceipt(d, ctx, id, version, itemIndex, digest) {
  const receipt = await q(
    d,
    'SELECT p.candidate_id,p.candidate_version,p.item_index,p.actor_id,p.input_hash,e.slug FROM discovery_promotions p JOIN events e ON e.id=p.event_id WHERE p.operation_id=?',
    ctx.operationId,
  ).first();
  if (!receipt) return null;
  if (
    receipt.candidate_id !== id ||
    receipt.candidate_version !== version ||
    receipt.item_index !== itemIndex ||
    receipt.actor_id !== ctx.actorId ||
    receipt.input_hash !== digest
  )
    throw new InputError('操作IDが別の変換に使用されています');
  return { slug: receipt.slug, replayed: true };
}
const finalize = (d, id, version, at) =>
  q(
    d,
    `UPDATE discovery_candidates SET state=CASE WHEN EXISTS(SELECT 1 FROM discovery_items i WHERE i.candidate_id=? AND i.generation=? AND i.state='PROMOTED') THEN 'PROMOTED' ELSE 'REJECTED' END,promoted_event_id=(SELECT event_id FROM discovery_items i WHERE i.candidate_id=? AND i.generation=? AND i.state='PROMOTED' ORDER BY item_index LIMIT 1),result_json=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND state='REVIEW' AND expires_at>? AND NOT EXISTS(SELECT 1 FROM discovery_items i WHERE i.candidate_id=? AND i.generation=? AND i.state='REVIEW')`,
    id,
    version,
    id,
    version,
    at,
    id,
    version,
    at,
    id,
    version,
  );
function normalizedCandidateUrl(raw) {
  const u = new URL(officialUrl(raw));
  u.hash = '';
  for (const key of [...u.searchParams.keys()])
    if (/^utm_/i.test(key) || ['gclid', 'fbclid'].includes(key.toLowerCase()))
      u.searchParams.delete(key);
  return u.href;
}
export function candidateUrl(raw, policy) {
  // Public shares and generic enqueues must pass the configured exact-origin policy.
  return allowedSource(normalizedCandidateUrl(raw), policy);
}
function reviewCandidateUrl(raw, policy) {
  const url = normalizedCandidateUrl(raw);
  // The API adapter may use official Connpass group subdomains. This exception
  // is private to API review import/promotion; it does not widen share ingestion.
  const connpassUrl = canonicalConnpassEventUrl(url);
  return connpassUrl ?? allowedSource(url, policy);
}
export function discovery(db, { policy, enabled = false, clock = Date.now } = {}) {
  const d = dbSession(db);
  return {
    // Internal service contract only. Caller must establish consent/authorization.
    async enqueue(raw, { refreshTerminal = false, retryFailed = false } = {}) {
      if (!enabled) throw new InputError('discovery disabled');
      const url = candidateUrl(raw, policy),
        now = clock(),
        at = iso(now),
        id = crypto.randomUUID();
      await q(
        d,
        'DELETE FROM discovery_candidates WHERE canonical_url=? AND expires_at<=?',
        url,
        at,
      ).run();
      await q(
        d,
        "INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at) SELECT ?,?,'DETECTED',?,?,?,? WHERE (SELECT count(*) FROM discovery_candidates)<1000 ON CONFLICT(canonical_url) DO NOTHING",
        id,
        url,
        at,
        at,
        iso(now + TTL),
        at,
      ).run();
      const row = await q(
        d,
        'SELECT id,state,version FROM discovery_candidates WHERE canonical_url=?',
        url,
      ).first();
      if (!row) throw new InputError('candidate capacity exceeded');
      if (
        row.id !== id &&
        (refreshTerminal || (retryFailed && row.state === 'FAILED')) &&
        (await this.refresh(row.id, row.version, { failedOnly: !refreshTerminal }))
      )
        return {
          id: row.id,
          state: 'DETECTED',
          version: row.version + 1,
          created: false,
          refreshed: true,
        };
      return { ...row, created: row.id === id };
    },
    // Authorized generic /share admission. A candidate must never be created or
    // refreshed by an ultimately rejected receipt. D1 batch serializes the
    // capacity checks, writes and result read in one transaction. The ordinary
    // internal enqueue and the Connpass API-only path retain their own contracts.
    async admitShared(raw) {
      if (!enabled) throw new InputError('discovery disabled');
      const url = candidateUrl(raw, policy);
      if (canonicalConnpassEventUrl(url)) throw new InputError('Connpass requires its API path');
      const now = clock(),
        at = iso(now),
        id = crypto.randomUUID();
      const canShare =
        'EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?) OR (SELECT count(*) FROM community_shared_urls)<10000';
      const [, , , receipt, check] = await d.batch([
        q(
          d,
          `DELETE FROM discovery_candidates WHERE canonical_url=? AND expires_at<=? AND (${canShare})`,
          url,
          at,
          url,
        ),
        q(
          d,
          `INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at) SELECT ?,?,'DETECTED',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM discovery_candidates WHERE canonical_url=?) AND (${canShare}) AND (SELECT count(*) FROM discovery_candidates)<1000 ON CONFLICT(canonical_url) DO NOTHING`,
          id,
          url,
          at,
          at,
          iso(now + TTL),
          at,
          url,
          url,
        ),
        // Only an already-shared URL may retry a failed candidate. Preserve the
        // old cooldown, version advance, and terminal review/rejection rules.
        q(
          d,
          `UPDATE discovery_candidates SET state='DETECTED',version=version+1,attempts=0,available_at=?,updated_at=?,expires_at=?,error_code=NULL,result_json=NULL,promoted_event_id=NULL WHERE canonical_url=? AND state='FAILED' AND updated_at<=? AND EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?)`,
          at,
          at,
          iso(now + TTL),
          url,
          iso(now - 3600000),
          url,
        ),
        q(
          d,
          `INSERT INTO community_shared_urls(canonical_url,first_shared_at) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?) AND EXISTS(SELECT 1 FROM discovery_candidates WHERE canonical_url=?) AND (SELECT count(*) FROM community_shared_urls)<10000 ON CONFLICT(canonical_url) DO NOTHING`,
          url,
          at,
          url,
          url,
        ),
        q(
          d,
          `SELECT EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?) AS shared,(SELECT state FROM discovery_candidates WHERE canonical_url=?) AS state,CASE WHEN EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?) THEN 0 ELSE (SELECT count(*) FROM community_shared_urls)>=10000 END AS full`,
          url,
          url,
          url,
        ),
      ]);
      const result = check.results?.[0];
      if (!result?.shared || !result.state)
        return { accepted: false, reason: result?.full ? 'capacity' : 'unavailable' };
      const duplicate = receipt.meta?.changes === 0;
      if (duplicate && result.state === 'FAILED') return { accepted: false, reason: 'retry later' };
      return { accepted: true, duplicate };
    },
    // Explicit refresh is rate-limited and never overwrites an active review.
    async refresh(id, version, { failedOnly = false } = {}) {
      if (!enabled) throw new InputError('discovery disabled');
      const now = clock(),
        at = iso(now);
      return Boolean(
        await q(
          d,
          "UPDATE discovery_candidates SET state='DETECTED',version=version+1,attempts=0,available_at=?,updated_at=?,expires_at=?,error_code=NULL,result_json=NULL,promoted_event_id=NULL WHERE id=? AND version=? AND state IN (" +
            (failedOnly ? "'FAILED'" : "'FAILED','REJECTED','PROMOTED'") +
            ') AND updated_at<=? RETURNING id',
          at,
          at,
          iso(now + TTL),
          id,
          version,
          iso(now - 3600000),
        ).first(),
      );
    },
    async claim() {
      if (!enabled) return null;
      const now = clock(),
        at = iso(now),
        lease = crypto.randomUUID();
      await q(
        d,
        "UPDATE discovery_candidates SET state='FAILED',lease_id=NULL,lease_until=NULL,error_code='attempt_limit',updated_at=? WHERE state='PROCESSING' AND lease_until<=? AND attempts>=?",
        at,
        at,
        MAX_ATTEMPTS,
      ).run();
      return await q(
        d,
        `UPDATE discovery_candidates SET state='PROCESSING',version=version+1,attempts=attempts+1,lease_id=?,lease_until=?,updated_at=? WHERE id=(SELECT id FROM discovery_candidates WHERE expires_at>? AND attempts<? AND NOT EXISTS(SELECT 1 FROM discovery_candidates active WHERE active.state='PROCESSING' AND active.lease_until>?) AND ((state='DETECTED' AND available_at<=?) OR (state='PROCESSING' AND lease_until<=?)) ORDER BY available_at,detected_at,id LIMIT 1) RETURNING id,canonical_url,version,lease_id,lease_until,attempts,expires_at`,
        lease,
        iso(now + LEASE),
        at,
        at,
        MAX_ATTEMPTS,
        at,
        at,
        at,
      ).first();
    },
    async complete(job, result) {
      const at = iso(clock()),
        body = JSON.stringify(result);
      if (
        !Array.isArray(result?.candidates) ||
        result.candidates.length < 1 ||
        result.candidates.length > 10 ||
        result.candidates.some((x) => !x || typeof x !== 'object')
      )
        throw new InputError('invalid candidate items');
      if (typeof body !== 'string' || body.length > 24000)
        throw new InputError('candidate result too large');
      return Boolean(
        await q(
          d,
          "UPDATE discovery_candidates SET state='REVIEW',result_json=?,error_code=NULL,lease_id=NULL,lease_until=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND lease_id=? AND state='PROCESSING' AND lease_until>? AND expires_at>? RETURNING id",
          body,
          at,
          job.id,
          job.version,
          job.lease_id,
          at,
          at,
        ).first(),
      );
    },
    // Connpass API targets are limited to explicitly shared official event URLs.
    async sharedConnpassEventIds(page = 0) {
      if (!Number.isSafeInteger(page) || page < 0) {
        throw new InputError('invalid Connpass target page');
      }
      const rows =
        (
          await q(
            d,
            "SELECT s.canonical_url FROM community_shared_urls s WHERE (s.canonical_url LIKE 'https://connpass.com/event/%' OR s.canonical_url LIKE 'https://%.connpass.com/event/%') AND NOT EXISTS(SELECT 1 FROM connpass_import_state i WHERE i.event_id=rtrim(substr(s.canonical_url,instr(s.canonical_url,'/event/')+7),'/') AND (i.state<>'RETRY' OR i.retry_at>?)) ORDER BY s.first_shared_at DESC,s.canonical_url LIMIT 10000",
            iso(clock()),
          ).all()
        ).results ?? [];
      const ids = [];
      const seen = new Set();
      for (const row of rows) {
        let url;
        try {
          url = canonicalConnpassEventUrl(row.canonical_url);
        } catch {
          continue;
        }
        if (!url) continue;
        const parts = new URL(url).pathname.split('/');
        const id = parts.length === 4 && parts[1] === 'event' && parts[3] === '' ? parts[2] : null;
        if (
          !id ||
          id.length > 16 ||
          [...id].some((char) => char < '0' || char > '9') ||
          seen.has(id)
        ) {
          continue;
        }
        seen.add(id);
        ids.push(id);
      }
      if (!ids.length) return [];
      const pageCount = Math.ceil(ids.length / 100);
      const offset = (page % pageCount) * 100;
      return ids.slice(offset, offset + 100);
    },
    async markConnpassRetry(eventIds, delayMs = 7 * 86400000) {
      if (
        !Array.isArray(eventIds) ||
        eventIds.length > 100 ||
        !Number.isSafeInteger(delayMs) ||
        delayMs < 60000 ||
        delayMs > 30 * 86400000
      )
        throw new InputError('invalid Connpass retry state');
      const ids = [...new Set(eventIds)];
      if (
        ids.some(
          (id) =>
            typeof id !== 'string' ||
            id.length < 1 ||
            id.length > 16 ||
            [...id].some((char) => char < '0' || char > '9'),
        )
      )
        throw new InputError('invalid Connpass event ID');
      if (!ids.length) return 0;
      const now = clock(),
        at = iso(now),
        retryAt = iso(now + delayMs);
      const result = await q(
        d,
        "WITH incoming AS (SELECT value AS event_id FROM json_each(?)) INSERT INTO connpass_import_state(event_id,canonical_url,state,updated_at,retry_at) SELECT event_id,NULL,'RETRY',?,? FROM incoming WHERE 1 ON CONFLICT(event_id) DO UPDATE SET canonical_url=NULL,state='RETRY',updated_at=excluded.updated_at,retry_at=excluded.retry_at WHERE connpass_import_state.state='RETRY' RETURNING event_id",
        JSON.stringify(ids),
        at,
        retryAt,
      ).all();
      return result.results?.length ?? 0;
    },
    async importReviewCandidates(items) {
      if (!enabled) throw new InputError('discovery disabled');
      if (!Array.isArray(items) || items.length > 100) throw new InputError('invalid source items');
      const now = clock(),
        at = iso(now),
        expires = iso(now + TTL),
        rows = [];
      for (const raw of items) {
        const url = reviewCandidateUrl(raw?.url, policy),
          item = raw?.candidate;
        if (canonicalConnpassEventUrl(url) !== url)
          throw new InputError('invalid Connpass event URL');
        if (
          !item ||
          typeof item !== 'object' ||
          item.requiresReview !== true ||
          !item.fields ||
          typeof item.fields.name !== 'string' ||
          !item.provenance ||
          item.provenance.url !== url
        )
          throw new InputError('invalid source candidate');
        const resultJson = JSON.stringify({
          candidates: [item],
          ambiguous: false,
          requiresReview: true,
        });
        if (resultJson.length > 24000) throw new InputError('candidate result too large');
        rows.push({ id: crypto.randomUUID(), url, resultJson });
      }
      if (!rows.length) return { imported: 0 };

      const payload = JSON.stringify(rows);
      // Legacy ingress may have queued a Connpass URL as a generic discovery
      // candidate. Only untouched pending rows with an exact shared URL may
      // transition into API review. Never replace reviewed/terminal results.
      const updated = await q(
        d,
        `WITH incoming AS (
          SELECT json_extract(value,'$.url') AS canonical_url,
                 json_extract(value,'$.resultJson') AS result_json,
                 CAST(key AS INTEGER) AS ordinal FROM json_each(?)
        )
        UPDATE discovery_candidates AS c
        SET state='REVIEW',version=version+1,result_json=(SELECT i.result_json FROM incoming i
                   WHERE i.canonical_url=c.canonical_url ORDER BY i.ordinal LIMIT 1),
            error_code=NULL,updated_at=?,expires_at=?,available_at=?
        WHERE c.expires_at>? AND (c.state='DETECTED' OR (c.state='FAILED' AND c.error_code='unsupported'))
          AND EXISTS(SELECT 1 FROM incoming i WHERE i.canonical_url=c.canonical_url)
          AND EXISTS(SELECT 1 FROM community_shared_urls s WHERE s.canonical_url=c.canonical_url)
          AND NOT EXISTS(SELECT 1 FROM discovery_items i WHERE i.candidate_id=c.id)
          AND NOT EXISTS(SELECT 1 FROM connpass_import_state s
            WHERE s.canonical_url=c.canonical_url AND s.state IN ('REVIEW','REJECTED','PROMOTED'))
        RETURNING id`,
        payload,
        at,
        expires,
        at,
        at,
      ).all();
      const inserted = await q(
        d,
        [
          'WITH incoming AS (',
          "SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.url') AS canonical_url,json_extract(value,'$.resultJson') AS result_json,CAST(key AS INTEGER) AS ordinal FROM json_each(?)",
          '), unique_incoming AS (',
          'SELECT id,canonical_url,result_json,ordinal FROM (SELECT id,canonical_url,result_json,ordinal,ROW_NUMBER() OVER (PARTITION BY canonical_url ORDER BY ordinal) AS duplicate_rank FROM incoming) WHERE duplicate_rank=1',
          '), eligible AS (',
          'SELECT id,canonical_url,result_json,ordinal FROM unique_incoming WHERE NOT EXISTS(SELECT 1 FROM discovery_candidates existing WHERE existing.canonical_url=unique_incoming.canonical_url)',
          '), ranked AS (',
          'SELECT id,canonical_url,result_json,ROW_NUMBER() OVER (ORDER BY ordinal) AS position FROM eligible',
          '), capacity AS (',
          'SELECT max(0,1000-count(*)) AS available FROM discovery_candidates',
          ')',
          "INSERT INTO discovery_candidates(id,canonical_url,state,detected_at,updated_at,expires_at,available_at,result_json) SELECT ranked.id,ranked.canonical_url,'REVIEW',?,?,?,?,ranked.result_json FROM ranked CROSS JOIN capacity WHERE ranked.position<=capacity.available ON CONFLICT(canonical_url) DO NOTHING RETURNING id",
        ].join(' '),
        payload,
        at,
        at,
        expires,
        at,
      ).all();
      return { imported: (inserted.results?.length ?? 0) + (updated.results?.length ?? 0) };
    },
    async fail(job, code, retryable = false, retryAfterMs = 0) {
      const now = clock(),
        at = iso(now),
        retry = retryable && job.attempts < MAX_ATTEMPTS;
      const reason = [
        'unavailable',
        'no_event',
        'ambiguous',
        'invalid_source',
        'attempt_limit',
        'rate_limited',
        'not_found',
        'forbidden',
        'unsupported',
        'too_large',
        'result_too_large',
      ].includes(code)
        ? code
        : 'unavailable';
      return Boolean(
        await q(
          d,
          "UPDATE discovery_candidates SET state=?,error_code=?,available_at=?,lease_id=NULL,lease_until=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND lease_id=? AND state='PROCESSING' AND lease_until>? AND expires_at>? RETURNING id",
          retry ? 'DETECTED' : 'FAILED',
          reason,
          iso(
            now +
              Math.max(
                Math.min(3600000, 60000 * 2 ** job.attempts),
                Math.min(86400000, Math.max(0, Number(retryAfterMs) || 0)),
              ),
          ),
          at,
          job.id,
          job.version,
          job.lease_id,
          at,
          at,
        ).first(),
      );
    },
    async review(limit = 20) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
        throw new InputError('invalid limit');
      const at = iso(clock());
      const rows =
        (
          await q(
            d,
            "SELECT c.id,c.canonical_url,c.version,c.result_json,c.updated_at,(SELECT json_group_array(json_object('index',i.item_index,'state',i.state)) FROM discovery_items i WHERE i.candidate_id=c.id AND i.generation=c.version) AS items_json,(SELECT json_group_array(h.hint) FROM community_role_hints h WHERE h.canonical_url=c.canonical_url AND h.expires_at>?) AS hints_json FROM discovery_candidates c WHERE c.state='REVIEW' AND c.expires_at>? ORDER BY c.updated_at,c.id LIMIT ?",
            at,
            at,
            limit,
          ).all()
        ).results ?? [];
      return rows.map(({ hints_json, ...row }) => {
        const hints = JSON.parse(hints_json ?? '[]');
        const items = JSON.parse(row.result_json ?? '{}')?.candidates;
        return {
          ...row,
          classification_suggestions: Array.isArray(items)
            ? items.map((candidate) =>
                roleHintSuggestions(candidate, hints, { ambiguous: items.length !== 1 }),
              )
            : [],
        };
      });
    },
    async failed({ limit = 20, offset = 0 } = {}) {
      if (!enabled) throw new InputError('discovery disabled');
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 50 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > 10000
      )
        throw new InputError('invalid page');
      return (
        (
          await q(
            d,
            "SELECT id,canonical_url,version,error_code,expires_at FROM discovery_candidates WHERE state='FAILED' AND expires_at>? ORDER BY updated_at DESC,id LIMIT ? OFFSET ?",
            iso(clock()),
            limit,
            offset,
          ).all()
        ).results ?? []
      );
    },
    async promoteManual(id, version, input, ctx) {
      if (!enabled) throw new InputError('discovery disabled');
      if (
        typeof id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
        !Number.isSafeInteger(version) ||
        version < 1 ||
        !validActorId(ctx?.operationId) ||
        !validActorId(ctx?.actorId)
      )
        throw new InputError('invalid review context');
      requireCapability(ctx, 'catalog:review');
      const event = validateEvent(input);
      const digest = await promotionDigest(event);
      const replay = () => promotionReceipt(d, ctx, id, version, MANUAL_ITEM_INDEX, digest);
      const prior = await replay();
      if (prior) return prior;
      const existing = await q(
        d,
        "SELECT canonical_url,error_code FROM discovery_candidates WHERE id=? AND version=? AND state='FAILED' AND expires_at>?",
        id,
        version,
        iso(clock()),
      ).first();
      if (!existing) throw new InputError('candidate changed or expired');
      if (
        reviewCandidateUrl(event.url, policy) !== existing.canonical_url ||
        !event.source_checked_at
      )
        throw new InputError('reviewed official URL and confirmation time required');
      const at = iso(clock()),
        eventId = crypto.randomUUID(),
        slug = 'event-' + eventId;
      const guard = "id=? AND version=? AND state='FAILED' AND expires_at>?";
      try {
        await d.batch([
          q(
            d,
            'INSERT INTO events(id,slug,updated_at) SELECT ?,?,? FROM discovery_candidates WHERE ' +
              guard,
            eventId,
            slug,
            at,
            id,
            version,
            at,
          ),
          q(
            d,
            'INSERT INTO event_revisions(event_id,version,payload,identity_key,category,start_at,deadline_at,support_status,created_at,operation_id,actor_id) SELECT id,1,?,?,?,?,?,?,?,?,? FROM events WHERE id=?',
            JSON.stringify(event),
            identityKey(event),
            event.category,
            event.start_at,
            event.deadline_at,
            event.support,
            at,
            ctx.operationId,
            ctx.actorId,
            eventId,
          ),
          q(
            d,
            'INSERT INTO discovery_promotions(operation_id,candidate_id,candidate_version,actor_id,input_hash,item_index,created_at,event_id) SELECT ?,?,?,?,?,?,?,id FROM events WHERE id=?',
            ctx.operationId,
            id,
            version,
            ctx.actorId,
            digest,
            MANUAL_ITEM_INDEX,
            at,
            eventId,
          ),
          q(
            d,
            'INSERT INTO revision_evidence(event_id,version,source_url,checked_at,method,extraction_json) SELECT id,1,?,?,?,? FROM events WHERE id=?',
            existing.canonical_url,
            event.source_checked_at,
            'manual-editor',
            JSON.stringify({ source_error: existing.error_code }),
            eventId,
          ),
          q(
            d,
            "UPDATE discovery_candidates SET state='PROMOTED',promoted_event_id=?,version=version+1,result_json=NULL,updated_at=? WHERE " +
              guard +
              ' AND EXISTS(SELECT 1 FROM events WHERE id=?)',
            eventId,
            at,
            id,
            version,
            at,
            eventId,
          ),
        ]);
      } catch (err) {
        const saved = await replay();
        if (saved) return saved;
        if (/identity conflict|UNIQUE constraint failed/i.test(String(err)))
          throw new InputError('existing event or operation conflict; review manually');
        throw err;
      }
      const saved = await replay();
      if (!saved) throw new InputError('candidate changed or expired');
      return { ...saved, replayed: false };
    },
    // Trusted editorial boundary: the caller must authenticate and authorize reviewer.
    // Promotion creates REVIEW only, never updates the public pointer.
    async promote(id, version, input, ctx) {
      const count = await q(
        d,
        'SELECT count(*) AS n FROM discovery_items WHERE candidate_id=? AND generation=?',
        id,
        version,
      ).first();
      if (count.n > 1) throw new InputError('select an individual event candidate');
      return this.promoteItem(id, version, 0, input, ctx);
    },
    async promoteItem(id, version, itemIndex, input, ctx) {
      if (!Number.isSafeInteger(itemIndex) || itemIndex < 0 || itemIndex >= 10)
        throw new InputError('invalid candidate item');
      if (!enabled) throw new InputError('discovery disabled');
      if (!validActorId(ctx?.operationId) || !validActorId(ctx?.actorId))
        throw new InputError('invalid reviewer context');
      requireCapability(ctx, 'catalog:review');
      const existing = await q(
        d,
        'SELECT c.state,c.version,c.canonical_url,c.promoted_event_id,i.item_json,i.state AS item_state,e.slug FROM discovery_candidates c LEFT JOIN events e ON e.id=c.promoted_event_id LEFT JOIN discovery_items i ON i.candidate_id=c.id AND i.generation=c.version AND i.item_index=? WHERE c.id=?',
        itemIndex,
        id,
      ).first();
      const e = validateEvent(input);
      const digest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(e))),
        ),
        (x) => x.toString(16).padStart(2, '0'),
      ).join('');
      const replay = async () => {
        const receipt = await q(
          d,
          'SELECT p.candidate_id,p.candidate_version,p.item_index,p.actor_id,p.input_hash,e.slug FROM discovery_promotions p JOIN events e ON e.id=p.event_id WHERE p.operation_id=?',
          ctx.operationId,
        ).first();
        if (!receipt) return null;
        if (
          receipt.candidate_id !== id ||
          receipt.candidate_version !== version ||
          receipt.item_index !== itemIndex ||
          receipt.actor_id !== ctx.actorId ||
          receipt.input_hash !== digest
        )
          throw new InputError('操作IDが別の変換に使用されています');
        return { slug: receipt.slug, replayed: true };
      };
      const prior = await replay();
      if (prior) return prior;
      if (
        !existing ||
        existing.state !== 'REVIEW' ||
        existing.version !== version ||
        existing.item_state !== 'REVIEW'
      )
        throw new InputError('candidate is not current');
      if (reviewCandidateUrl(e.url, policy) !== existing.canonical_url || !e.source_checked_at)
        throw new InputError('reviewed official URL and confirmation time required');
      const at = iso(clock()),
        eventId = crypto.randomUUID(),
        slug = 'event-' + eventId;
      const guard =
        "id=? AND version=? AND state='REVIEW' AND expires_at>? AND EXISTS(SELECT 1 FROM discovery_items i WHERE i.candidate_id=discovery_candidates.id AND i.generation=discovery_candidates.version AND i.item_index=? AND i.state='REVIEW')";
      try {
        await d.batch([
          q(
            d,
            'INSERT INTO events(id,slug,updated_at) SELECT ?,?,? FROM discovery_candidates WHERE ' +
              guard,
            eventId,
            slug,
            at,
            id,
            version,
            at,
            itemIndex,
          ),
          q(
            d,
            'INSERT INTO event_revisions(event_id,version,payload,identity_key,category,start_at,deadline_at,support_status,created_at,operation_id,actor_id) SELECT id,1,?,?,?,?,?,?,?,?,? FROM events WHERE id=?',
            JSON.stringify(e),
            identityKey(e),
            e.category,
            e.start_at,
            e.deadline_at,
            e.support,
            at,
            ctx.operationId,
            ctx.actorId,
            eventId,
          ),
          q(
            d,
            'INSERT INTO discovery_promotions(operation_id,candidate_id,candidate_version,actor_id,input_hash,item_index,created_at,event_id) SELECT ?,?,?,?,?,?,?,id FROM events WHERE id=?',
            ctx.operationId,
            id,
            version,
            ctx.actorId,
            digest,
            itemIndex,
            at,
            eventId,
          ),
          q(
            d,
            'INSERT INTO revision_evidence(event_id,version,source_url,checked_at,method,extraction_json) SELECT id,1,?,?,?,? FROM events WHERE id=?',
            existing.canonical_url,
            e.source_checked_at,
            'reviewed-discovery',
            existing.item_json ?? '{}',
            eventId,
          ),
          q(
            d,
            "UPDATE discovery_items SET state='PROMOTED',event_id=? WHERE candidate_id=? AND generation=? AND item_index=? AND state='REVIEW' AND EXISTS(SELECT 1 FROM events WHERE id=?)",
            eventId,
            id,
            version,
            itemIndex,
            eventId,
          ),
          finalize(d, id, version, at),
        ]);
      } catch (err) {
        const saved = await replay();
        if (saved) return saved;
        if (/identity conflict|UNIQUE constraint failed/i.test(String(err)))
          throw new InputError('existing event or operation conflict; review manually');
        throw err;
      }
      const saved = await replay();
      if (!saved) throw new InputError('candidate changed or expired');
      return { ...saved, replayed: false };
    },
    async rejectItem(id, version, itemIndex) {
      const at = iso(clock());
      const result = await d.batch([
        q(
          d,
          "UPDATE discovery_items SET state='REJECTED' WHERE candidate_id=? AND generation=? AND item_index=? AND state='REVIEW' AND EXISTS(SELECT 1 FROM discovery_candidates c WHERE c.id=? AND c.version=? AND c.state='REVIEW' AND c.expires_at>?)",
          id,
          version,
          itemIndex,
          id,
          version,
          at,
        ),
        finalize(d, id, version, at),
      ]);
      return (result[0]?.meta?.changes ?? 0) > 0;
    },
    async reject(id, version) {
      const at = iso(clock());
      const result = await d.batch([
        q(
          d,
          "UPDATE discovery_items SET state='REJECTED' WHERE candidate_id=? AND generation=? AND state='REVIEW' AND EXISTS(SELECT 1 FROM discovery_candidates c WHERE c.id=? AND c.version=? AND c.state='REVIEW' AND c.expires_at>?)",
          id,
          version,
          id,
          version,
          at,
        ),
        finalize(d, id, version, at),
      ]);
      return (result[0]?.meta?.changes ?? 0) > 0;
    },
    // Advisory only: skip an expensive target scan when the provider is already
    // deferred. The atomic reserve below remains the sole admission decision.
    async providerRequestDue(provider, { intervalMs = 60 * 60 * 1000, dailyLimit = 24 } = {}) {
      validateProviderQuota(provider, intervalMs, dailyLimit);
      const at = iso(clock());
      const row = await q(
        d,
        'SELECT next_at,day,requests FROM discovery_provider_limits WHERE provider=?',
        provider,
      ).first();
      if (row?.day === at.slice(0, 10) && row.requests >= dailyLimit)
        return { due: false, reason: 'daily_limit' };
      if (row && row.next_at > at) return { due: false, reason: 'interval' };
      return { due: true };
    },
    async reserveProviderRequest(provider, { intervalMs = 60 * 60 * 1000, dailyLimit = 24 } = {}) {
      validateProviderQuota(provider, intervalMs, dailyLimit);
      const now = clock(),
        at = iso(now),
        day = at.slice(0, 10);
      const reserved = await q(
        d,
        'INSERT INTO discovery_provider_limits(provider,next_at,day,requests) VALUES(?,?,?,1) ON CONFLICT(provider) DO UPDATE SET next_at=excluded.next_at,day=excluded.day,requests=CASE WHEN discovery_provider_limits.day=excluded.day THEN discovery_provider_limits.requests+1 ELSE 1 END WHERE discovery_provider_limits.next_at<=? AND (discovery_provider_limits.day<>excluded.day OR discovery_provider_limits.requests<?) RETURNING provider,next_at,day,requests',
        provider,
        iso(now + intervalMs),
        day,
        at,
        dailyLimit,
      ).first();
      if (reserved)
        return { reserved: true, nextAt: reserved.next_at, requests: reserved.requests };

      const row = await q(
        d,
        'SELECT next_at,day,requests FROM discovery_provider_limits WHERE provider=?',
        provider,
      ).first();
      const daily = !!row && row.day === day && row.requests >= dailyLimit;
      const tomorrow = new Date(
        Date.UTC(
          new Date(now).getUTCFullYear(),
          new Date(now).getUTCMonth(),
          new Date(now).getUTCDate() + 1,
        ),
      ).toISOString();
      return {
        reserved: false,
        reason: daily ? 'daily_limit' : 'interval',
        nextAt: daily ? tomorrow : (row?.next_at ?? iso(now + intervalMs)),
      };
    },
    async deferProviderRequest(provider, delay) {
      if (!Number.isFinite(delay) || delay <= 0) return;
      await q(
        d,
        'UPDATE discovery_provider_limits SET next_at=max(next_at,?) WHERE provider=?',
        iso(clock() + Math.min(delay, 86400000)),
        provider,
      ).run();
    },
    async reserveHost(job) {
      if (!enabled) return false;
      const now = clock(),
        at = iso(now),
        origin = new URL(job.canonical_url).origin,
        day = at.slice(0, 10);
      const reserved = await q(
        d,
        `INSERT INTO discovery_host_limits(origin,next_at,day,requests) SELECT ?,?,?,1 WHERE EXISTS(SELECT 1 FROM discovery_candidates WHERE id=? AND version=? AND lease_id=? AND canonical_url=? AND state='PROCESSING' AND lease_until>? AND expires_at>?) ON CONFLICT(origin) DO UPDATE SET next_at=excluded.next_at,day=excluded.day,requests=CASE WHEN discovery_host_limits.day=excluded.day THEN discovery_host_limits.requests+1 ELSE 1 END WHERE discovery_host_limits.next_at<=? AND (discovery_host_limits.day<>excluded.day OR discovery_host_limits.requests<24) RETURNING origin`,
        origin,
        iso(now + 60000),
        day,
        job.id,
        job.version,
        job.lease_id,
        job.canonical_url,
        at,
        at,
        at,
      ).first();
      // A slow D1 round trip may consume the reservation, but never start a
      // new external request after the claimed lease or candidate expires.
      if (reserved) {
        const after = iso(clock());
        return job.lease_until > after && job.expires_at > after;
      }
      const row = await q(
        d,
        'SELECT next_at,day,requests FROM discovery_host_limits WHERE origin=?',
        origin,
      ).first();
      // No host row is expected when the claim was stale before reservation.
      if (!row) return false;
      const deferredNow = clock(),
        deferredAt = iso(deferredNow),
        deferredDay = deferredAt.slice(0, 10);
      const available =
        row.day === deferredDay && row.requests >= 24
          ? Math.max(Date.parse(row.next_at), Date.parse(deferredDay + 'T00:00:00Z') + 86400000)
          : Date.parse(row.next_at);
      await q(
        d,
        "UPDATE discovery_candidates SET state='DETECTED',attempts=attempts-1,available_at=?,lease_id=NULL,lease_until=NULL,version=version+1,updated_at=? WHERE id=? AND version=? AND lease_id=? AND state='PROCESSING' AND lease_until>? AND expires_at>?",
        iso(Math.max(deferredNow + 1000, available)),
        deferredAt,
        job.id,
        job.version,
        job.lease_id,
        deferredAt,
        deferredAt,
      ).run();
      return false;
    },
    async deferHost(job, delay) {
      if (!Number.isFinite(delay) || delay <= 0) return;
      await q(
        d,
        'UPDATE discovery_host_limits SET next_at=max(next_at,?) WHERE origin=?',
        iso(clock() + Math.min(delay, 86400000)),
        new URL(job.canonical_url).origin,
      ).run();
    },
    async purgeExpired() {
      await q(
        d,
        'DELETE FROM community_role_hints WHERE rowid IN (SELECT rowid FROM community_role_hints WHERE expires_at<=? ORDER BY expires_at LIMIT 100)',
        iso(clock()),
      ).run();
      await q(d, 'DELETE FROM revision_reviews WHERE expires_at<=?', iso(clock())).run();
      await q(
        d,
        'DELETE FROM discovery_promotions WHERE operation_id IN (SELECT operation_id FROM discovery_promotions WHERE created_at<? ORDER BY created_at LIMIT 100)',
        iso(clock() - 30 * 86400000),
      ).run();
      await q(
        d,
        'DELETE FROM discovery_host_limits WHERE next_at<?',
        iso(clock() - 7 * 86400000),
      ).run();
      const result = await q(
        d,
        'DELETE FROM discovery_candidates WHERE id IN (SELECT id FROM discovery_candidates WHERE expires_at<=? ORDER BY expires_at LIMIT 100)',
        iso(clock()),
      ).run();
      return result.meta?.changes ?? 0;
    },
  };
}
