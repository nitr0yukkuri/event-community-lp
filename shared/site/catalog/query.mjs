import { REGION_GROUPS, TOPIC_TAGS } from '../../catalog/facets.mjs';
import { baseQuery, CATEGORIES, MAX_PAGE, PAGE_SIZE, canonicalPath } from './constants.mjs';
import { TAGS, AUDIENCES } from '../../catalog/taxonomy.mjs';
import { geographyConflicts, PREFECTURES } from '../../catalog/domain.mjs';
import { jstDate } from '../../search/contract.mjs';
import { escapeHtml as esc } from '../html.mjs';

function parseListOptions(url, fixed = {}) {
  const p = baseQuery(url);
  if ([...p.keys()].some((k) => p.getAll(k).length !== 1)) return null;
  for (const [k, v] of [...p]) if (v === '') p.delete(k);
  const keys = [
    'category',
    'support',
    'deadline',
    'when',
    'page',
    'region',
    'format',
    'tag',
    'topic',
    'audience',
    'fee',
    'networking',
    'q',
    'sort',
    'country',
    'prefecture',
    'travelSupport',
    'lodgingSupport',
    'vocationalEligible',
    'startDate',
    'endDate',
  ];
  if ([...p.keys()].some((k) => !keys.includes(k) || p.getAll(k).length !== 1)) return null;
  if (
    (fixed.category && p.has('category') && p.get('category') !== fixed.category) ||
    (fixed.region && p.has('region') && p.get('region') !== fixed.region) ||
    (fixed.format && p.has('format') && p.get('format') !== fixed.format)
  )
    return null;
  const category = fixed.category ?? p.get('category') ?? null;
  const supportOnly = ['deadline_future', 'deadline_passed'].includes(p.get('support'))
    ? p.get('support')
    : (fixed.support ?? p.get('support') === 'yes');
  const when = p.get('when') ?? 'upcoming';
  const deadline = p.get('deadline');
  const pageNum = p.get('page') ?? '1';
  if (
    (category !== null && !CATEGORIES.includes(category)) ||
    !['upcoming', 'past', 'completed', 'all'].includes(when) ||
    (deadline !== null && !['future', 'passed', 'unknown'].includes(deadline)) ||
    !/^[1-9]\d{0,3}$/.test(pageNum) ||
    Number(pageNum) > MAX_PAGE ||
    (p.has('support') && !['yes', 'deadline_future', 'deadline_passed'].includes(p.get('support')))
  )
    return null;
  const region = fixed.region ?? p.get('region'),
    format = fixed.format ?? p.get('format'),
    tag = p.get('tag'),
    topic = p.get('topic'),
    audience = p.get('audience'),
    fee = p.get('fee'),
    networking = p.get('networking'),
    q = p.get('q'),
    sort = p.get('sort') ?? 'date';
  if (
    (region !== null && region !== 'overseas' && !Object.hasOwn(REGION_GROUPS, region)) ||
    (format !== null && !['online', 'offline', 'hybrid'].includes(format)) ||
    (tag !== null && !Object.hasOwn(TAGS, tag)) ||
    (topic !== null && !Object.hasOwn(TOPIC_TAGS, topic)) ||
    (audience !== null && !Object.hasOwn(AUDIENCES, audience)) ||
    (fee !== null && !['free', 'paid'].includes(fee)) ||
    (networking !== null && networking !== 'yes') ||
    (q !== null && (!q.trim() || q.length > 80)) ||
    !['date', 'new', 'deadline'].includes(sort)
  )
    return null;
  const country = p.get('country'),
    prefecture = p.get('prefecture');
  if (
    (country !== null && country !== 'JP') ||
    (prefecture !== null && !PREFECTURES.includes(prefecture)) ||
    ['travelSupport', 'lodgingSupport', 'vocationalEligible'].some(
      (k) => p.has(k) && p.get(k) !== 'true',
    )
  )
    return null;
  let startFrom = null,
    startBefore = null;
  try {
    if (p.has('startDate')) startFrom = jstDate(p.get('startDate'));
    if (p.has('endDate')) startBefore = jstDate(p.get('endDate'));
  } catch {
    return null;
  }
  if (startFrom && startBefore && startFrom >= startBefore) return null;
  return {
    category,
    support: supportOnly,
    deadline,
    region,
    format,
    tag,
    topic,
    audience,
    fee,
    networking,
    q,
    sort,
    country,
    prefecture,
    travelSupport: p.has('travelSupport') ? true : null,
    lodgingSupport: p.has('lodgingSupport') ? true : null,
    vocationalEligible: p.has('vocationalEligible') ? true : null,
    startFrom,
    startBefore,
    when,
    page: Number(pageNum),
    offset: (Number(pageNum) - 1) * PAGE_SIZE,
    limit: PAGE_SIZE + 1,
  };
}
export function listOptions(url, fixed = {}) {
  const opts = parseListOptions(url, fixed);
  return opts && geographyConflicts(opts).length === 0 ? opts : null;
}
// Render invalid combinations back to the user only when every individual field
// is valid. These options must never be passed to catalog.list().
export function conflictingListForm(url, fixed = {}) {
  const opts = parseListOptions(url, fixed);
  if (!opts) return null;
  const conflicts = geographyConflicts(opts);
  return conflicts.length ? { opts, conflicts } : null;
}
export function pageLink(url, num) {
  const p = baseQuery(url);
  if (num === 1) p.delete('page');
  else p.set('page', String(num));
  return esc(canonicalPath(url.pathname) + (p.size ? '?' + p.toString() : ''));
}
export function queryFor(url, opts) {
  const p = baseQuery(url);
  for (const [key, val] of [...p]) if (!val || key === 'page') p.delete(key);
  for (const [key, val] of [
    ['category', opts.category],
    ['support', opts.support === true ? 'yes' : opts.support],
    ['region', opts.region],
    ['format', opts.format],
  ])
    if (val && !p.has(key)) p.set(key, String(val));
  return p;
}
