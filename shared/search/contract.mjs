import { REGION_GROUPS, TOPIC_TAGS } from '../catalog/facets.mjs';
import { TAGS, AUDIENCES } from '../catalog/taxonomy.mjs';
import { InputError, PREFECTURES, assertGeography } from '../catalog/domain.mjs';
export { PREFECTURES, assertGeography } from '../catalog/domain.mjs';
const en = (values, description) => ({ type: 'string', enum: values, description });
const yes = (description) => ({ type: 'boolean', const: true, description });
const date = (description) => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description });
export const searchProperties = {
  category: en(['conference', 'hackathon', 'meetup', 'other'], 'Event type'),
  region: en(
    Object.keys(REGION_GROUPS),
    'Confirmed Japanese physical venue region (see prefecture groups)',
  ),
  topic: en(
    Object.keys(TOPIC_TAGS),
    'Confirmed technology topic; infrastructure unions cloud, SRE and network-related tags',
  ),
  prefecture: en(PREFECTURES, 'Exact prefecture'),
  format: en(['online', 'offline', 'hybrid'], 'Exact format; online does not include hybrid'),
  tag: en(Object.keys(TAGS), 'One confirmed technology tag'),
  audience: en(Object.keys(AUDIENCES), 'Confirmed audience tag; student is NOT student-only'),
  fee: en(['free', 'paid'], 'Event fee, not social event fee'),
  networking: en(['yes'], 'Confirmed networking event'),
  support: en(
    ['yes', 'deadline_future'],
    'Support exists / confirmed deadline in future, NOT proof of open applications',
  ),
  travelSupport: yes('Confirmed student travel support'),
  lodgingSupport: yes('Confirmed student lodging support'),
  vocationalEligible: yes(
    'Confirmed vocational school eligibility for student support, not general attendance',
  ),
  startDate: date('Inclusive event start date JST'),
  endDate: date('Exclusive event start date JST'),
  q: {
    type: 'string',
    minLength: 1,
    maxLength: 80,
    description: 'Literal keyword in name/description/organizer',
  },
  sort: en(['date', 'new', 'deadline'], 'Order'),
  page: { type: 'integer', minimum: 1, maximum: 20 },
  limit: { type: 'integer', minimum: 1, maximum: 10 },
};
export function jstDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new InputError('Invalid date');
  const ms = Date.parse(s + 'T00:00:00+09:00');
  if (!Number.isFinite(ms) || new Date(ms + 9 * 3600000).toISOString().slice(0, 10) !== s)
    throw new InputError('Invalid date');
  return new Date(ms).toISOString();
}
export function validateSearch(input = {}, { scholarship = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new InputError('Invalid tool arguments');
  for (const [k, v] of Object.entries(input)) {
    const s = Object.hasOwn(searchProperties, k) ? searchProperties[k] : null;
    if (
      !s ||
      typeof v !== (s.type === 'integer' ? 'number' : s.type) ||
      (s.enum && !s.enum.includes(v)) ||
      (s.const !== undefined && v !== s.const) ||
      (s.type === 'integer' && (!Number.isSafeInteger(v) || v < s.minimum || v > s.maximum)) ||
      (s.type === 'string' &&
        (v.length > (s.maxLength ?? 100) ||
          !v.trim() ||
          (s.pattern && !new RegExp(s.pattern).test(v))))
    )
      throw new InputError('Invalid argument: ' + k);
  }
  const { startDate, endDate, page = 1, limit = 5, support, ...rest } = input;
  const startFrom = startDate ? jstDate(startDate) : null,
    startBefore = endDate ? jstDate(endDate) : null;
  if (startFrom && startBefore && startFrom >= startBefore)
    throw new InputError('Invalid date interval');
  assertGeography(rest);
  return {
    ...rest,
    country: 'JP',
    support: support === 'deadline_future' ? 'deadline_future' : support === 'yes' || scholarship,
    startFrom,
    startBefore,
    offset: (page - 1) * limit,
    limit: limit + 1,
    page,
    pageSize: limit,
  };
}
