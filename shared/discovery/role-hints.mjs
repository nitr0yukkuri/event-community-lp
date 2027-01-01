import { FACET_LABELS, ROLE_HINTS, TOPIC_TAGS, isRoleHint } from '../catalog/facets.mjs';
import { TAGS } from '../catalog/taxonomy.mjs';
import { categoryLabels, InputError } from '../catalog/domain.mjs';

const TTL = 7 * 86400000;
export function validateRoleHints(value) {
  if (!Array.isArray(value) || value.length > ROLE_HINTS.length || !value.every(isRoleHint))
    throw new InputError('invalid classification hints');
  return [...new Set(value)].sort();
}

// Only after the authorized bridge has registered a canonical shared URL. This
// evidence is private, expires, and cannot modify candidate state or event revisions.
export async function recordRoleHints(db, url, value, now = Date.now()) {
  const hints = validateRoleHints(value);
  if (!hints.length) return;
  const at = new Date(now).toISOString(),
    expires = new Date(now + TTL).toISOString();
  await db
    .prepare(
      `INSERT INTO community_role_hints(canonical_url,hint,observed_at,expires_at)
     SELECT ?,h.value,?,? FROM json_each(?) h
     WHERE EXISTS(SELECT 1 FROM community_shared_urls WHERE canonical_url=?)
       AND NOT EXISTS(SELECT 1 FROM discovery_candidates WHERE canonical_url=? AND state IN ('PROMOTED','REJECTED'))
       AND NOT EXISTS(SELECT 1 FROM connpass_import_state WHERE canonical_url=? AND state IN ('PROMOTED','REJECTED'))
       AND NOT EXISTS(SELECT 1 FROM event_revisions r JOIN events e ON e.id=r.event_id
         AND e.published_version=r.version WHERE r.identity_key=?||char(10)||r.start_at)
     ON CONFLICT(canonical_url,hint) DO UPDATE SET observed_at=excluded.observed_at, expires_at=excluded.expires_at
     WHERE community_role_hints.expires_at<=excluded.observed_at`,
    )
    .bind(url, at, expires, JSON.stringify(hints), url, url, url, url)
    .run();
}
const known = (raw, dict) =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((v) => typeof v === 'string' && Object.hasOwn(dict, v)))].sort()
    : [];
export function roleHintSuggestions(candidate, rawHints, { ambiguous = false } = {}) {
  const hints = ambiguous ? [] : validateRoleHints(rawHints);
  const official = candidate?.classification ?? {};
  const categories = known(
    official.categoryCandidates ?? (official.category ? [official.category] : []),
    categoryLabels,
  );
  const tags = known(official.tags, TAGS);
  const topics = Object.entries(TOPIC_TAGS)
    .filter(([, candidates]) => candidates.some((v) => tags.includes(v)))
    .map(([k]) => k);
  const hintedCategories = hints
    .filter((v) => v.startsWith('category:'))
    .map((v) => v.split(':')[1]);
  const hintedTopics = hints.filter((v) => v.startsWith('topic:')).map((v) => v.split(':')[1]);
  const possibleCategories = [...new Set([...categories, ...hintedCategories])].sort();
  const possibleTopics = [...new Set([...topics, ...hintedTopics])].sort();
  // For operator review only. A role is never official evidence of time,
  // eligibility, support, location, format, or even technology/category.
  return {
    officialCategories: categories,
    officialTags: tags,
    officialTopics: topics,
    roleHints: hints.map((hint) => {
      const [axis, value] = hint.split(':');
      return { hint, label: FACET_LABELS[axis][value], source: 'discord-role-mention' };
    }),
    candidateCategories: possibleCategories,
    candidateTopics: possibleTopics,
    categoryConflict: possibleCategories.length > 1,
    hintsAmbiguous: ambiguous,
    requiresReview: true,
  };
}
