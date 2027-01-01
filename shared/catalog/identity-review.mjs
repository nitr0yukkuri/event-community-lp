import { identityKey, instant, officialUrl } from './domain.mjs';
import { requireCapability } from './review.mjs';

const LIMIT = 20;
// This is an internal operator lookup of reserved identities, never a public
// event projection or a decision that two events are the same occurrence.
const SELECT = `SELECT i.identity_key,e.slug,e.state,e.head_version,h.start_at AS head_start_at,e.published_version,p.start_at AS published_start_at FROM event_identities i JOIN events e ON e.id=i.event_id JOIN event_revisions h ON h.event_id=e.id AND h.version=e.head_version LEFT JOIN event_revisions p ON p.event_id=e.id AND p.version=e.published_version`;
export async function identityMatches(db, { url, start }, ctx) {
  requireCapability(ctx, 'catalog:review');
  // Use exactly the existing persisted key algorithm, not a new canonical
  // identity convention. officialUrl validates and removes fragments first.
  const prefix = identityKey({ url: officialUrl(url), start_at: '' });
  const requested = instant(start, '開催日時')?.utc ?? null;
  const exact = requested === null ? null : prefix + requested;
  const d = typeof db.withSession === 'function' ? db.withSession('first-primary') : db;
  // The identity PK is BINARY text; newline separates URL from UTC timestamp.
  // The next character after newline gives an exact indexed range, with no
  // LIKE wildcard semantics even if an official URL contains '%' or '_'.
  const upper = prefix.slice(0, -1) + '\u000b';
  const preferred = exact
    ? await d
        .prepare(SELECT + ' WHERE i.identity_key=?')
        .bind(exact)
        .first()
    : null;
  const available = LIMIT - (preferred ? 1 : 0);
  const rows =
    (
      await d
        .prepare(
          SELECT +
            ' WHERE i.identity_key>=? AND i.identity_key<? AND i.identity_key<>? ORDER BY i.identity_key LIMIT ?',
        )
        .bind(prefix, upper, exact ?? '', available + 1)
        .all()
    ).results ?? [];
  return {
    requested_start_at: requested,
    truncated: rows.length > available,
    matches: [...(preferred ? [preferred] : []), ...rows.slice(0, available)].map((row) => ({
      slug: row.slug,
      state: row.state,
      match: row.identity_key === exact ? 'same_start' : 'same_url',
      reserved_start_at: row.identity_key.slice(prefix.length),
      head_version: row.head_version,
      head_start_at: row.head_start_at,
      published_version: row.published_version,
      published_start_at: row.published_start_at,
    })),
  };
}
