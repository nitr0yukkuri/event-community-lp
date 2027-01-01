import { EDITORIAL_NOTE } from './editorial-attribution.mjs';
import { REGION_GROUPS } from './facets.mjs';
import { TAGS, AUDIENCES, AXES, knownTags } from './taxonomy.mjs';
const CATEGORIES = ['conference', 'hackathon', 'meetup', 'other'];
const FORMATS = ['online', 'offline', 'hybrid'];
const STATUSES = ['scheduled', 'postponed', 'cancelled', 'completed'];
export const categoryLabels = {
  conference: 'カンファレンス',
  hackathon: 'ハッカソン',
  meetup: '勉強会・LT',
  other: 'その他',
};
export class InputError extends Error {}
export const PREFECTURES = [
  '北海道',
  '青森県',
  '岩手県',
  '宮城県',
  '秋田県',
  '山形県',
  '福島県',
  '茨城県',
  '栃木県',
  '群馬県',
  '埼玉県',
  '千葉県',
  '東京都',
  '神奈川県',
  '新潟県',
  '富山県',
  '石川県',
  '福井県',
  '山梨県',
  '長野県',
  '岐阜県',
  '静岡県',
  '愛知県',
  '三重県',
  '滋賀県',
  '京都府',
  '大阪府',
  '兵庫県',
  '奈良県',
  '和歌山県',
  '鳥取県',
  '島根県',
  '岡山県',
  '広島県',
  '山口県',
  '徳島県',
  '香川県',
  '愛媛県',
  '高知県',
  '福岡県',
  '佐賀県',
  '長崎県',
  '熊本県',
  '大分県',
  '宮崎県',
  '鹿児島県',
  '沖縄県',
];
// The API and the recoverable Web form use the same geography conflict rules.
export function geographyConflicts({
  region = null,
  prefecture = null,
  format = null,
  country = null,
} = {}) {
  const issues = [];
  if (region !== null && region !== 'overseas' && !Object.hasOwn(REGION_GROUPS, region))
    issues.push('invalid-region');
  if (format === 'online' && (region || prefecture)) issues.push('online-venue');
  if (region === 'overseas' && (prefecture || country === 'JP')) issues.push('overseas-japan');
  if (region && region !== 'overseas' && prefecture && !REGION_GROUPS[region]?.includes(prefecture))
    issues.push('prefecture-region');
  return issues;
}
export function assertGeography(input = {}) {
  const conflicts = geographyConflicts(input);
  if (conflicts.length) throw new InputError('Conflicting geography: ' + conflicts.join(', '));
}
const fail = (message) => {
  throw new InputError(message);
};
function string(value, label, max, required = false) {
  if (value == null || value === '') {
    if (required) fail(label + 'は必須です');
    return null;
  }
  if (typeof value !== 'string') fail(label + 'が不正です');
  const s = value.trim();
  if (!s && !required) return null;
  if (!s || [...s].length > max || /[\u0000-\u001f\u007f]/u.test(s))
    fail(label + 'の長さ・文字が不正です');
  return s;
}
function choice(value, allowed, label, fallback) {
  const v = value ?? fallback;
  if (!allowed.includes(v)) fail(label + 'が不正です');
  return v;
}
export function officialUrl(raw, required = true) {
  const s = string(raw, '公式URL', 1200, required);
  if (s === null) return null;
  let url;
  try {
    url = new URL(s);
  } catch {
    fail('公式URLが不正です');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes('.') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    host.includes(':') ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid') ||
    host === 'localhost'
  )
    fail('公開HTTPS公式URLを指定してください');
  if (
    ['discord.gg', 'discord.com', 'cdn.discordapp.com', 'media.discordapp.net'].includes(host) ||
    [...url.searchParams.keys()].some((k) =>
      /^(?:token|access_token|auth|authorization|signature|sig|key|api_key|password|session|invite|code|credential|expires|x-amz-.+|x-goog-.+)$/i.test(
        k,
      ),
    )
  )
    fail('限定・認証付きURLは公開できません');
  if (url.hash && /(?:token|auth|secret|signature|password|invite|access)[=:]/i.test(url.hash))
    fail('限定URLは公開できません');
  if (/\/(?:private|invite|secret|token|auth|share-token)(?:\/|$)/i.test(url.pathname))
    fail('限定URLは公開できません');
  url.hash = '';
  // Persist only canonical URLs that can pass the same validation on read.
  if (url.href.length > 1200) fail('公式URLの長さ・文字が不正です');
  return url.href;
}
export function instant(raw, label, required = false) {
  const s = string(raw, label, 40, required);
  if (s === null) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/.exec(s);
  if (!m) fail(label + 'は2027-01-20T10:00+09:00形式で入力してください');
  const [, y, mo, d, h, min, sec = '00', offset] = m;
  const year = Number(y),
    month = Number(mo),
    day = Number(d),
    hour = Number(h),
    minute = Number(min),
    second = Number(sec);
  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate() ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    fail(label + 'が不正です');
  if (offset !== 'Z') {
    const oh = Number(offset.slice(1, 3)),
      om = Number(offset.slice(4, 6));
    if (oh > 14 || om > 59 || (oh === 14 && om !== 0)) fail(label + 'のUTCオフセットが不正です');
  }
  const at = Date.parse(s);
  if (!Number.isFinite(at)) fail(label + 'が不正です');
  return { original: s, utc: new Date(at).toISOString() };
}
// A program belongs to the immutable event revision, not the current draft.
function programs(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 8) fail('支援制度は最大8件です');
  const seen = new Set();
  return raw.map((p) => {
    if (
      !p ||
      typeof p !== 'object' ||
      Array.isArray(p) ||
      typeof p.id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,39}$/.test(p.id ?? '') ||
      seen.has(p.id)
    )
      fail('支援制度IDが不正です');
    seen.add(p.id);
    const deadline = instant(p.deadline, '支援制度応募期限');
    return {
      id: p.id,
      name: string(p.name, '支援制度名', 120, true),
      provider: string(p.provider, '提供者', 120),
      url: officialUrl(p.url),
      deadline: deadline?.original ?? null,
      deadline_at: deadline?.utc ?? null,
      eligibility: string(p.eligibility, '支援対象', 500),
      benefits: string(p.benefits, '支援内容', 500),
      travel_support: choice(p.travel_support, AXES.travel_support, '交通費支援', 'unknown'),
      lodging_support: choice(p.lodging_support, AXES.lodging_support, '宿泊費支援', 'unknown'),
      ticket_support: choice(p.ticket_support, AXES.ticket_support, '参加費支援', 'unknown'),
      vocational_eligible: choice(
        p.vocational_eligible,
        AXES.vocational_eligible,
        '専門学生の支援資格',
        'unknown',
      ),
    };
  });
}
export function validateEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('入力が不正です');
  const name = string(input.name, 'イベント名', 150, true);
  const url = officialUrl(input.url);
  const start = instant(input.start, '開催日時', true);
  const end = instant(input.end, '終了日時');
  const deadline = instant(input.deadline, '募集期限');
  const supportDeadline = instant(input.support_deadline, '学生支援期限');
  if (end && end.utc < start.utc) fail('終了日時が開始日時より前です');
  const support = choice(input.support, ['yes', 'no', 'unknown'], '学生支援', 'unknown');
  const scholarship_programs = programs(input.scholarship_programs);
  if (scholarship_programs.length && support !== 'yes') fail('支援制度と支援有無が矛盾しています');
  const supportDetails = string(input.support_details, '学生支援の条件・内容', 500);
  const supportUrl = officialUrl(input.support_url, false);
  if (support === 'yes' && !supportUrl && !scholarship_programs.length)
    fail('学生支援ありの場合は公式支援URLが必要です');
  if (support === 'no' && (supportDeadline || supportDetails || supportUrl))
    fail('支援なしと支援情報が矛盾しています');
  const format = choice(input.format, FORMATS, '開催形式');
  const location = string(input.location, '開催地域・会場', 150);
  if (format !== 'online' && !location)
    fail('現地・ハイブリッド開催は地域または会場を指定してください');
  const country = string(input.address_country, '国コード', 2);
  if (country && !/^[A-Z]{2}$/.test(country)) fail('国コードはJPなどの2文字で入力してください');
  let tags, audiences;
  try {
    tags = knownTags(input.tags, TAGS);
    audiences = knownTags(input.audiences, AUDIENCES);
  } catch {
    fail('タグまたは対象者が不正です');
  }
  const axes = Object.fromEntries(
    Object.entries(AXES).map(([k, values]) => [k, choice(input[k], values, k, 'unknown')]),
  );
  if (
    support !== 'yes' &&
    ['travel_support', 'lodging_support', 'ticket_support', 'vocational_eligible'].some(
      (k) => axes[k] === 'yes',
    )
  )
    fail('学生支援の情報が矛盾しています');
  const checked = instant(input.source_checked_at, '公式情報確認日時');
  const technical_relevance = choice(
    input.technical_relevance,
    ['yes', 'no', 'unknown'],
    '技術イベント対象',
    'unknown',
  );
  const listing_permission = choice(
    input.listing_permission,
    ['yes', 'no', 'unknown'],
    '外部掲載許可',
    'unknown',
  );
  return {
    tags,
    audiences,
    ...axes,
    technical_relevance,
    listing_permission,
    source_checked_at: checked?.original ?? null,
    name,
    url,
    start: start.original,
    start_at: start.utc,
    end: end?.original ?? null,
    end_at: end?.utc ?? null,
    deadline: deadline?.original ?? null,
    deadline_at: deadline?.utc ?? null,
    category: choice(input.category, CATEGORIES, 'カテゴリ'),
    format,
    location,
    organizer: string(input.organizer, '主催者', 150),
    venue_name: string(input.venue_name, '会場名', 150),
    street_address: string(input.street_address, '番地・住所', 200),
    address_locality: string(input.address_locality, '市区町村', 100),
    address_region: string(input.address_region, '都道府県', 100),
    address_country: string(input.address_country, '国コード', 2),
    postal_code: string(input.postal_code, '郵便番号', 20),
    fee: string(input.fee, '参加費・通貨', 120),
    description: string(input.description, '独自の紹介文', 600),
    event_status: choice(input.event_status, STATUSES, '開催状況', 'scheduled'),
    registration: choice(input.registration, ['open', 'closed', 'unknown'], '募集状況', 'unknown'),
    support,
    scholarship_programs,
    support_details: supportDetails,
    support_url: supportUrl,
    support_deadline: supportDeadline?.original ?? null,
    support_deadline_at: supportDeadline?.utc ?? null,
  };
}
export function requirePublishable(e, now = Date.now()) {
  if (
    e.listing_permission !== 'yes' ||
    e.technical_relevance !== 'yes' ||
    !e.source_checked_at ||
    Date.parse(e.source_checked_at) > now + 60000
  )
    fail('外部掲載可否・技術イベント対象・公式情報確認日時を確定してください');
  return e;
}
export function validActorId(s) {
  return typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(s);
}
export function identityKey(event) {
  const u = new URL(event.url);
  u.hash = '';
  for (const key of [...u.searchParams.keys()])
    if (/^utm_/i.test(key) || ['gclid', 'fbclid'].includes(key.toLowerCase()))
      u.searchParams.delete(key);
  return u.href + '\n' + event.start_at;
}
export function validSlug(value) {
  return (
    typeof value === 'string' &&
    /^event-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
  );
}
export function validVersion(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 1000000;
}
export function registrationStatus(e, now = Date.now()) {
  if (
    e.event_status === 'cancelled' ||
    e.event_status === 'completed' ||
    e.event_status === 'postponed'
  )
    return 'closed';
  if (
    (e.deadline_at && Date.parse(e.deadline_at) <= now) ||
    Date.parse(e.end_at ?? e.start_at) <= now
  )
    return 'closed';
  return e.registration;
}
export function supportStatus(e, now = Date.now()) {
  if (e.support !== 'yes') return e.support === 'no' ? 'none' : 'unknown';
  if (
    e.event_status === 'cancelled' ||
    e.event_status === 'completed' ||
    e.event_status === 'postponed' ||
    Date.parse(e.end_at ?? e.start_at) <= now
  )
    return 'closed';
  if (e.scholarship_programs?.length) {
    if (e.scholarship_programs.some((p) => p.deadline_at && Date.parse(p.deadline_at) > now))
      return 'deadline_future';
    return e.scholarship_programs.some((p) => !p.deadline_at) ? 'unknown' : 'closed';
  }
  if (e.support_deadline_at && Date.parse(e.support_deadline_at) <= now) return 'closed';
  return e.support_deadline_at ? 'deadline_future' : 'unknown';
}
export function transitionAllowed(action, state, hasPublished) {
  if (action === 'approve' || action === 'reject') return state === 'REVIEW';
  if (action === 'unpublish') return hasPublished;
  return false;
}
// Explicit public allowlist even if a future internal writer adds other fields.
export function eventPhase(e, now = Date.now()) {
  if (['cancelled', 'postponed', 'completed'].includes(e.event_status)) return e.event_status;
  if (Date.parse(e.start_at) > now) return 'scheduled';
  if (e.end_at) return Date.parse(e.end_at) <= now ? 'completed' : 'ongoing';
  return 'started_unknown';
}
export function publicEvent(row, now = Date.now()) {
  if (!row || !validSlug(row.slug)) throw Error('invalid public row');
  const e = validateEvent(JSON.parse(row.payload));
  return {
    ...e,
    scholarship_recheck_required: Boolean(row.scholarship_recheck_required),
    event_recheck_required: Boolean(row.event_recheck_required),
    slug: row.slug,
    verified_at: e.source_checked_at,
    editorial_note: EDITORIAL_NOTE,
    published_at: row.published_at,
    first_published_at: row.first_published_at ?? row.published_at,
    event_phase: eventPhase(e, now),
    revision: row.published_version ?? null,
    stale:
      !Number.isFinite(Date.parse(e.source_checked_at)) ||
      now - Date.parse(e.source_checked_at) > 14 * 86400000,
    registration_state: registrationStatus(e, now),
    support_state: supportStatus(e, now),
  };
}
