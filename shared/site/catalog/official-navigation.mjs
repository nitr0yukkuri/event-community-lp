import { officialUrl } from '../../catalog/domain.mjs';

// This is an explicit opt-in for reviewed, exact destination URLs, not a
// permission inferred from catalog publication or a domain-wide allowlist.
const MAX_POLICY_LENGTH = 32768;
const MAX_APPROVED_URLS = 100;
const PUBLIC_QUERY_KEYS = new Set(['id', 'event_id', 'event', 'lang', 'locale', 'page', 'date']);
const SOURCE = 'utm_source=techsaba';

export function officialNavigationUrl(raw, policy) {
  if (typeof raw !== 'string' || typeof policy !== 'string' || policy.length > MAX_POLICY_LENGTH)
    return raw;
  try {
    const approved = JSON.parse(policy);
    if (
      !Array.isArray(approved) ||
      approved.length > MAX_APPROVED_URLS ||
      approved.some((entry) => typeof entry !== 'string') ||
      !approved.includes(raw)
    )
      return raw;

    // Reuse the public URL boundary; do not normalize or reserialize a
    // destination for attribution. Existing query/fragment bytes stay intact.
    const url = new URL(raw);
    if (url.href !== raw || officialUrl(raw) !== raw.split('#')[0]) return raw;
    if (url.hash && !/^#[a-zA-Z0-9_-]+$/.test(url.hash)) return raw;
    const keys = [...url.searchParams.keys()];
    // Reject all unknown or ambiguous parameters, including existing campaign
    // attribution, credentials, signatures and duplicate keys.
    if (keys.some((key) => !PUBLIC_QUERY_KEYS.has(key)) || new Set(keys).size !== keys.length)
      return raw;
    if ([...url.searchParams.values()].some((v) => !/^[a-zA-Z0-9_.-]{1,64}$/.test(v))) return raw;

    const hashIndex = raw.indexOf('#');
    const base = hashIndex < 0 ? raw : raw.slice(0, hashIndex);
    const hash = hashIndex < 0 ? '' : raw.slice(hashIndex);
    const separator = base.includes('?') ? (base.endsWith('?') ? '' : '&') : '?';
    const tagged = base + separator + SOURCE + hash;
    return tagged.length <= 1200 ? tagged : raw;
  } catch {
    return raw;
  }
}
