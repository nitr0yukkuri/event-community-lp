import { fetchOfficial, allowedSource, extractCandidates } from '../../shared/sources/official.mjs';
import {
  canAutomaticallyFetchEvent,
  guardAutomaticEventRequest,
  noIndependentHistorySql,
} from '../../shared/catalog/independent-source-boundary.mjs';
import { validateEvent } from '../../shared/catalog/domain.mjs';
const primary = (db) =>
  typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
const prepare = (db, sql, ...args) => db.prepare(sql).bind(...args);
export function classifyCandidates(event, candidates) {
  if (!candidates.length) return 'no_structured_data';
  const matches = candidates.filter((c) => c.name?.trim() === event.name);
  if (matches.length !== 1) return candidates.length === 1 ? 'possible_change' : 'ambiguous';
  const c = matches[0];
  const start =
    typeof c.start === 'string' && /(Z|[+-]\d{2}:\d{2})$/.test(c.start) ? Date.parse(c.start) : NaN;
  if (!Number.isFinite(start) || start !== Date.parse(event.start_at)) return 'possible_change';
  if (
    c.end &&
    (!event.end_at ||
      !Number.isFinite(Date.parse(c.end)) ||
      Date.parse(c.end) !== Date.parse(event.end_at))
  )
    return 'possible_change';
  const officialStatus = c.eventStatus?.split('/').at(-1);
  const statusMap = {
    EventScheduled: 'scheduled',
    EventCancelled: 'cancelled',
    EventPostponed: 'postponed',
    EventRescheduled: 'scheduled',
  };
  if (
    officialStatus &&
    (officialStatus === 'EventRescheduled' ||
      (statusMap[officialStatus] && statusMap[officialStatus] !== event.event_status))
  )
    return 'possible_change';
  if (c.organizer && event.organizer && c.organizer !== event.organizer) return 'possible_change';
  if (c.venue_name && event.venue_name && c.venue_name !== event.venue_name)
    return 'possible_change';
  return 'match'; // Name/start/status check only; never implies other fields are verified.
}
// Capture the exact support baseline before network I/O. Writes are revision-bound
// and reject concurrent observations rather than replacing a newer baseline.
async function observeEvent(db, row, env, request, at) {
  if (!(await canAutomaticallyFetchEvent(db, row.id))) return 'superseded';
  const e = validateEvent(JSON.parse(row.payload));
  let result,
    supportResult = 'not_applicable',
    supportHash = null;
  try {
    allowedSource(e.url, env.SOURCE_RULES);
    try {
      if (!(await canAutomaticallyFetchEvent(db, row.id))) return 'superseded';
      const f = await fetchOfficial(
        e.url,
        env.SOURCE_RULES,
        guardAutomaticEventRequest(db, row.id, request),
      );
      result = classifyCandidates(e, extractCandidates(f.text, f.url, f.contentType));
    } catch {
      result = 'unavailable';
    }
  } catch {
    result = 'not_allowed';
  }
  if (e.support_url && e.support_url !== e.url) {
    // The preceding approved revision may supply a comparison hash, never
    // evidence of accuracy. Use it only when the official support URL matches.
    let baseline = row.support_hash;
    if (!baseline) {
      const previous = await prepare(
        db,
        `SELECT c.support_hash FROM publication_evidence a JOIN event_revisions r ON r.event_id=a.event_id AND r.version=a.version JOIN source_checks c ON c.event_id=r.event_id AND c.revision=r.version WHERE a.event_id=? AND a.version=(SELECT max(version) FROM publication_evidence WHERE event_id=? AND version<?) AND json_extract(r.payload,'$.support_url')=?`,
        row.id,
        row.id,
        row.published_version,
        e.support_url,
      ).first();
      baseline = previous?.support_hash ?? null;
    }
    try {
      allowedSource(e.support_url, env.SOURCE_RULES);
      try {
        if (!(await canAutomaticallyFetchEvent(db, row.id))) return 'superseded';
        const f = await fetchOfficial(
          e.support_url,
          env.SOURCE_RULES,
          guardAutomaticEventRequest(db, row.id, request),
        );
        supportHash = Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.text))),
          (x) => x.toString(16).padStart(2, '0'),
        ).join('');
        supportResult = !baseline
          ? 'baseline'
          : baseline === supportHash
            ? 'unchanged_candidate'
            : 'possible_change';
      } catch {
        supportResult = 'unavailable';
      }
    } catch {
      supportResult = 'not_allowed';
    }
  }
  const saved = await prepare(
    db,
    `INSERT INTO source_checks(event_id,revision,checked_at,result,support_result,support_hash,pending_event_change,pending_support_change) SELECT e.id,e.published_version,?,?,?,?,?,? FROM events e JOIN public_events p ON p.slug=e.slug LEFT JOIN source_checks c ON c.event_id=e.id AND c.revision=e.published_version WHERE e.id=? AND ${noIndependentHistorySql} AND e.published_version=? AND c.checked_at IS ? AND c.support_hash IS ? ON CONFLICT(event_id,revision) DO UPDATE SET checked_at=excluded.checked_at,result=excluded.result,support_result=excluded.support_result,support_hash=coalesce(excluded.support_hash,source_checks.support_hash),pending_event_change=max(source_checks.pending_event_change,excluded.pending_event_change),pending_support_change=max(source_checks.pending_support_change,excluded.pending_support_change) WHERE source_checks.checked_at<excluded.checked_at`,
    at,
    result,
    supportResult,
    supportHash,
    ['possible_change', 'ambiguous'].includes(result) ? 1 : 0,
    supportResult === 'possible_change' ? 1 : 0,
    row.id,
    row.published_version,
    row.checked_at ?? null,
    row.support_hash ?? null,
  ).run();
  return saved.meta?.changes === 0
    ? 'superseded'
    : supportResult === 'possible_change'
      ? 'possible_change'
      : result;
}
export async function checkSources(env, request = fetch, now = Date.now()) {
  if (env.SOURCE_CRON_ENABLED !== 'true' || env.SOURCE_FETCH_ENABLED !== 'true') return [];
  const db = primary(env.EVENTS_DB),
    cutoff = new Date(now - 24 * 3600000).toISOString(),
    at = new Date(now).toISOString(),
    soon = new Date(now + 7 * 86400000).toISOString();
  // As with scholarship checks, keep one oldest-due slot for fairness and
  // use the other slots for upcoming application deadlines.
  const rows =
    (
      await prepare(
        db,
        `WITH due AS (SELECT e.id,e.published_version,r.payload,c.checked_at,c.support_hash,r.start_at,coalesce(c.checked_at,'') AS last_checked,CASE WHEN (r.deadline_at BETWEEN ? AND ?) OR (json_extract(r.payload,'$.support_deadline_at') BETWEEN ? AND ?) OR EXISTS(SELECT 1 FROM json_each(r.payload,'$.scholarship_programs') j WHERE json_extract(j.value,'$.deadline_at') BETWEEN ? AND ?) THEN 0 ELSE 1 END AS priority FROM events e JOIN event_revisions r ON r.event_id=e.id AND r.version=e.published_version LEFT JOIN source_checks c ON c.event_id=e.id AND c.revision=e.published_version WHERE e.published_version IS NOT NULL AND ${noIndependentHistorySql} AND EXISTS(SELECT 1 FROM public_events p WHERE p.slug=e.slug) AND coalesce(json_extract(r.payload,'$.end_at'),r.start_at)>=? AND (c.checked_at IS NULL OR c.checked_at<=?)), ranked AS (SELECT *,row_number() OVER(ORDER BY last_checked,start_at,id) AS oldest FROM due) SELECT * FROM ranked ORDER BY CASE WHEN oldest=1 THEN 0 ELSE 1 END,priority,last_checked,start_at,id LIMIT 5`,
        at,
        soon,
        at,
        soon,
        at,
        soon,
        at,
        cutoff,
      ).all()
    ).results ?? [];
  const results = [];
  for (const row of rows) {
    let result = await observeEvent(db, row, env, request, at);
    // If approval replaced the observed revision, re-fetch the *new* public
    // revision once. Never reuse an old revision's classification or URL.
    if (result === 'superseded') {
      const latest = await prepare(
        db,
        `SELECT e.id,e.published_version,p.payload,c.checked_at,c.support_hash FROM events e JOIN public_events p ON p.slug=e.slug LEFT JOIN source_checks c ON c.event_id=e.id AND c.revision=p.published_version WHERE e.id=? AND ${noIndependentHistorySql} AND p.published_version<>? AND coalesce(json_extract(p.payload,'$.end_at'),p.start_at)>=? AND (c.checked_at IS NULL OR c.checked_at<=?)`,
        row.id,
        row.published_version,
        at,
        cutoff,
      ).first();
      if (latest) result = await observeEvent(db, latest, env, request, at);
    }
    results.push(result);
  }
  return results;
}
export async function redactOldActors(db, days, now = Date.now()) {
  if (!Number.isInteger(days) || days < 30 || days > 365) return false;
  const d = primary(db),
    cutoff = new Date(now - days * 86400000).toISOString();
  await d.batch([
    prepare(
      d,
      'UPDATE event_actions SET actor_id=NULL WHERE occurred_at<? AND actor_id IS NOT NULL',
      cutoff,
    ),
    prepare(
      d,
      "UPDATE event_revisions SET actor_id='redacted' WHERE created_at<? AND actor_id!='redacted'",
      cutoff,
    ),
    prepare(
      d,
      'UPDATE events SET last_actor_id=NULL WHERE updated_at<? AND last_actor_id IS NOT NULL',
      cutoff,
    ),
    prepare(
      d,
      "UPDATE review_confirmation_receipts SET actor_id='[redacted]' WHERE reviewed_at<? AND actor_id!='[redacted]'",
      cutoff,
    ),
    prepare(
      d,
      "UPDATE scholarship_observation_resolutions SET actor_id='[redacted]' WHERE resolved_at<? AND actor_id!='[redacted]'",
      cutoff,
    ),
    prepare(d, 'DELETE FROM revision_reviews WHERE reviewed_at<? AND expires_at<?', cutoff, cutoff),
  ]);
  return true;
}
export async function runMaintenance(env) {
  const results = [],
    failed = [];
  const run = async (name, job) => {
    try {
      const value = await job();
      if (Array.isArray(value)) results.push(...value);
    } catch {
      failed.push(name);
      console.error('publisher_maintenance_failed', name);
    }
  };
  if (env.AUDIT_RETENTION_DAYS)
    await run('retention', () => redactOldActors(env.EVENTS_DB, Number(env.AUDIT_RETENTION_DAYS)));
  await run('event_sources', () => checkSources(env));
  await run('scholarship_sources', () => checkScholarshipSources(env));
  if (results.length)
    console.log(
      'publisher_source_check_counts',
      JSON.stringify(
        Object.fromEntries(
          [...new Set(results)].map((x) => [x, results.filter((v) => v === x).length]),
        ),
      ),
    );
  if (failed.length) throw Error('Maintenance failed: ' + failed.join(','));
}

/** Bounded, revision-specific checks. A change remains pending until a new
 * editorial revision is published; a later identical fetch cannot clear it. */
export async function checkScholarshipSources(env, request = fetch, now = Date.now()) {
  if (
    env.SOURCE_CRON_ENABLED !== 'true' ||
    env.SOURCE_FETCH_ENABLED !== 'true' ||
    env.SCHOLARSHIP_CHECK_ENABLED !== 'true'
  )
    return [];
  const db = primary(env.EVENTS_DB),
    at = new Date(now).toISOString(),
    cutoff = new Date(now - 24 * 3600000).toISOString(),
    soon = new Date(now + 7 * 86400000).toISOString();
  // Reserve one oldest-due slot. Deadline preference cannot starve it.
  const rows =
    (
      await prepare(
        db,
        `WITH due AS (SELECT e.id,p.published_version,json_extract(j.value,'$.id') AS program_id,json_extract(j.value,'$.url') AS source_url,c.content_hash,coalesce(c.checked_at,'') AS last_checked,CASE WHEN json_extract(j.value,'$.deadline_at') BETWEEN ? AND ? THEN 0 ELSE 1 END AS priority FROM public_events p JOIN events e ON e.slug=p.slug JOIN json_each(p.payload,'$.scholarship_programs') j LEFT JOIN scholarship_source_checks c ON c.event_id=e.id AND c.revision=p.published_version AND c.program_id=json_extract(j.value,'$.id') WHERE ${noIndependentHistorySql} AND coalesce(json_extract(p.payload,'$.end_at'),p.start_at)>? AND json_extract(p.payload,'$.event_status') NOT IN ('cancelled','completed','postponed') AND (c.checked_at IS NULL OR c.checked_at<=?)), ranked AS (SELECT *,row_number() OVER(ORDER BY last_checked,id,program_id) AS oldest FROM due) SELECT * FROM ranked ORDER BY CASE WHEN oldest=1 THEN 0 ELSE 1 END,priority,last_checked,id,program_id LIMIT 3`,
        at,
        soon,
        at,
        cutoff,
      ).all()
    ).results ?? [];
  const results = [],
    fetched = new Map();
  const observe = async (row, cache) => {
    if (!(await canAutomaticallyFetchEvent(db, row.id))) return 'superseded';
    let hash = null,
      result;
    try {
      allowedSource(row.source_url, env.SOURCE_RULES);
      try {
        if (!(await canAutomaticallyFetchEvent(db, row.id))) return 'superseded';
        if (!cache.has(row.source_url))
          cache.set(
            row.source_url,
            fetchOfficial(
              row.source_url,
              env.SOURCE_RULES,
              guardAutomaticEventRequest(db, row.id, request),
            ).then(async (f) =>
              Array.from(
                new Uint8Array(
                  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.text)),
                ),
                (x) => x.toString(16).padStart(2, '0'),
              ).join(''),
            ),
          );
        hash = await cache.get(row.source_url);
        result = !row.content_hash
          ? 'baseline'
          : hash === row.content_hash
            ? 'unchanged_candidate'
            : 'possible_change';
      } catch {
        result = 'unavailable';
      }
    } catch {
      result = 'not_allowed';
    }
    // Compare the exact baseline captured before fetching. A carried observation may
    // follow an approval only when the same program/source and baseline still exist.
    // Equal timestamps never overwrite a completed observation; stale results are discarded.
    const saved = await prepare(
      db,
      `INSERT INTO scholarship_source_checks(event_id,revision,program_id,checked_at,source_url,result,content_hash,pending_change) SELECT e.id,e.published_version,?,?,?,?,?,? FROM events e JOIN public_events p ON p.slug=e.slug JOIN json_each(p.payload,'$.scholarship_programs') j ON json_extract(j.value,'$.id')=? AND json_extract(j.value,'$.url')=? LEFT JOIN scholarship_source_checks c ON c.event_id=e.id AND c.revision=p.published_version AND c.program_id=json_extract(j.value,'$.id') WHERE e.id=? AND ${noIndependentHistorySql} AND (e.published_version=? OR c.checked_at IS NOT NULL) AND c.checked_at IS nullif(?,'') AND c.content_hash IS ? ON CONFLICT(event_id,revision,program_id) DO UPDATE SET checked_at=excluded.checked_at,result=excluded.result,content_hash=coalesce(excluded.content_hash,scholarship_source_checks.content_hash),pending_change=max(scholarship_source_checks.pending_change,excluded.pending_change) WHERE scholarship_source_checks.checked_at<excluded.checked_at`,
      row.program_id,
      at,
      row.source_url,
      result,
      hash,
      result === 'possible_change' ? 1 : 0,
      row.program_id,
      row.source_url,
      row.id,
      row.published_version,
      row.last_checked,
      row.content_hash,
    ).run();
    return saved.meta?.changes === 0 ? 'superseded' : result;
  };
  for (const row of rows) {
    let result = await observe(row, fetched);
    if (result === 'superseded') {
      // Re-fetch once only for a new published revision with the same program
      // and source, still due. Do not reuse a response from before approval.
      const latest = await prepare(
        db,
        `SELECT e.id,p.published_version,json_extract(j.value,'$.id') AS program_id,json_extract(j.value,'$.url') AS source_url,c.content_hash,coalesce(c.checked_at,'') AS last_checked FROM public_events p JOIN events e ON e.slug=p.slug JOIN json_each(p.payload,'$.scholarship_programs') j ON json_extract(j.value,'$.id')=? AND json_extract(j.value,'$.url')=? LEFT JOIN scholarship_source_checks c ON c.event_id=e.id AND c.revision=p.published_version AND c.program_id=json_extract(j.value,'$.id') WHERE e.id=? AND ${noIndependentHistorySql} AND p.published_version<>? AND coalesce(json_extract(p.payload,'$.end_at'),p.start_at)>? AND json_extract(p.payload,'$.event_status') NOT IN ('cancelled','completed','postponed') AND (c.checked_at IS NULL OR c.checked_at<=?)`,
        row.program_id,
        row.source_url,
        row.id,
        row.published_version,
        at,
        cutoff,
      ).first();
      if (latest) result = await observe(latest, new Map());
    }
    results.push(result);
  }
  return results;
}
