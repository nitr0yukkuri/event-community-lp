// An independent official source policy authorizes manual review only. A
// subsequent ordinary revision/revocation must not reopen automatic fetching.
// The old shared-event path remains governed by its existing SOURCE_RULES.
export const noIndependentHistorySql =
  'NOT EXISTS(SELECT 1 FROM independent_official_attestations independent WHERE independent.event_id=e.id)';

export async function canAutomaticallyFetchEvent(db, value, bySlug = false) {
  const d = typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
  const row = await d
    .prepare(
      'SELECT 1 AS eligible FROM events e WHERE ' +
        (bySlug ? 'e.slug=?' : 'e.id=?') +
        ' AND ' +
        noIndependentHistorySql,
    )
    .bind(value)
    .first();
  return row?.eligible === 1;
}

// Check again for each actual transport call, including redirects. Existing
// network operations already in flight cannot be undone; no new hop is started
// after a known independent conversion, and publishers reject stale writes.
export function guardAutomaticEventRequest(db, value, request, bySlug = false) {
  return async (...args) => {
    if (!(await canAutomaticallyFetchEvent(db, value, bySlug)))
      throw Error('Automatic source fetch not authorized');
    return await request(...args);
  };
}
