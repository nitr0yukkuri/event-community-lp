// Operator-only aggregate telemetry. No row identifiers, URLs, or source text.
export async function discoveryHealth(db, now = Date.now()) {
  const d = typeof db?.withSession === 'function' ? db.withSession('first-primary') : db;
  const at = new Date(now).toISOString();
  const result = await d
    .prepare(
      `SELECT state,
        SUM(CASE WHEN expires_at > ? THEN 1 ELSE 0 END) AS active,
        MIN(CASE WHEN expires_at > ? THEN updated_at END) AS oldest,
        SUM(CASE WHEN expires_at <= ? THEN 1 ELSE 0 END) AS expired
       FROM discovery_candidates GROUP BY state`,
    )
    .bind(at, at, at)
    .all();
  const counts = {
    detected: 0,
    processing: 0,
    review: 0,
    failed: 0,
    rejected: 0,
    promoted: 0,
    expired: 0,
  };
  let oldestReviewSeconds = null;
  let expiredRemaining = 0;
  for (const row of result.results ?? []) {
    const state = typeof row.state === 'string' ? row.state.toLowerCase() : '';
    if (!Object.hasOwn(counts, state)) continue;
    if (!Number.isSafeInteger(row.active) || !Number.isSafeInteger(row.expired))
      throw Error('invalid discovery aggregate');
    counts[state] = row.active;
    expiredRemaining += row.expired;
    if (state === 'review' && row.active > 0) {
      const updatedAt = Date.parse(row.oldest);
      if (Number.isFinite(updatedAt))
        oldestReviewSeconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
    }
  }
  const rowsRead = result.meta?.rows_read;
  return {
    ...counts,
    expired_remaining: expiredRemaining,
    oldest_review_updated_age_seconds: oldestReviewSeconds,
    rows_read: Number.isSafeInteger(rowsRead) && rowsRead >= 0 ? rowsRead : null,
  };
}
