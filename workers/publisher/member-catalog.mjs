import { FACET_LABELS } from '../../shared/catalog/facets.mjs';
import { EDITORIAL_NOTE } from '../../shared/catalog/editorial-attribution.mjs';
import {
  categoryLabels,
  validSlug,
  assertGeography,
  officialUrl,
} from '../../shared/catalog/domain.mjs';
import { TAGS } from '../../shared/catalog/taxonomy.mjs';
import { searchProperties } from '../../shared/search/contract.mjs';
import {
  MAX_PAGE,
  PAGE_SIZE,
  MEMBER_PAGE_SIZE,
  MEMBER_WINDOWS,
  pathFor,
  statuses,
} from '../../shared/site/catalog/constants.mjs';
import { siteConfigFromEnv } from '../../shared/site/seo.mjs';

// The site API owns filtering, publication/consent checks and the catalog feature gate.
// The smaller Discord page is a server-side bounded window into one public API page.
export const SIZE = MEMBER_PAGE_SIZE;
const maxPage = (MAX_PAGE * PAGE_SIZE) / SIZE;
const prefix = 'evlist3';
const blank = () => ({
  category: '',
  support: '',
  when: 'upcoming',
  tag: '',
  region: '',
  topic: '',
  format: '',
  deadline: '',
  page: 1,
});
const periods = {
  upcoming: '開催予定・開催中',
  completed: '開催終了',
  past: '過去（中止・終了未確認含む）',
  all: '過去を含むすべて',
};
const deadlines = {
  '': '一般募集期限：指定なし',
  future: '一般募集期限前',
  passed: '一般募集期限経過',
  unknown: '一般募集期限未確認',
};
const supports = {
  '': '学生支援：指定なし',
  yes: '学生支援あり',
  deadline_future: '学生支援期限前',
  deadline_passed: '学生支援期限経過（全期限確認済み）',
};
const roleAxes = ['category', 'support', 'tag', 'region', 'topic', 'format'];
function validFilter(key, value) {
  return (
    typeof value === 'string' &&
    roleAxes.includes(key) &&
    (key === 'support'
      ? value !== '' && Object.hasOwn(supports, value)
      : key === 'region'
        ? Object.hasOwn(FACET_LABELS.region, value)
        : searchProperties[key].enum.includes(value))
  );
}
function validState(s) {
  return (
    roleAxes.every((k) => s[k] === '' || validFilter(k, s[k])) &&
    Object.hasOwn(periods, s.when) &&
    Object.hasOwn(deadlines, s.deadline) &&
    Number.isSafeInteger(s.page) &&
    s.page >= 1 &&
    s.page <= maxPage
  );
}
const labels = {
  support: supports,
  category: categoryLabels,
  tag: TAGS,
  region: FACET_LABELS.region,
  topic: FACET_LABELS.topic,
  format: { online: 'オンライン', offline: '現地開催', hybrid: 'ハイブリッド' },
};
function roleChoices(ids, raw) {
  if (!Array.isArray(ids) || typeof raw !== 'string' || raw.length > 16000) return [];
  let map;
  try {
    map = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!map || typeof map !== 'object' || Array.isArray(map)) return [];
  const roles = new Set(ids),
    result = new Map();
  for (const [id, spec] of Object.entries(map)) {
    if (result.size >= 25) break;
    if (!/^\d{17,22}$/.test(id) || !roles.has(id) || typeof spec !== 'string') continue;
    const pair = spec.split(':');
    if (pair.length !== 2 || !validFilter(...pair) || (pair[0] === 'support' && pair[1] !== 'yes'))
      continue;
    result.set(spec, { label: labels[pair[0]][pair[1]], value: spec });
  }
  return [...result.values()];
}
// Versioned enum offsets keep all custom_id values below Discord's 100-character limit.
// Always validate the decoded state; unknown offsets, negative or oversized values fail closed.
const stateKeys = [...roleAxes, 'when', 'deadline'];
const valuesFor = (key) =>
  key === 'when'
    ? Object.keys(periods)
    : key === 'deadline'
      ? Object.keys(deadlines)
      : key === 'support'
        ? Object.keys(supports)
        : ['', ...Object.keys(labels[key])];
function id(action, s) {
  return [
    prefix,
    action,
    ...stateKeys.map((key) => valuesFor(key).indexOf(s[key]).toString(36)),
    s.page,
  ].join('|');
}
export function isMemberCatalog(i) {
  return (
    (i.type === 2 && i.data?.type === 1 && i.data.name === 'events') ||
    (i.type === 3 &&
      typeof i.data?.custom_id === 'string' &&
      i.data.custom_id.startsWith(prefix + '|'))
  );
}
function readState(i, choices) {
  const d = i.data;
  if (i.type === 2) {
    const s = blank(),
      seen = new Set();
    const options = d.options ?? [];
    if (!Array.isArray(options)) throw Error('invalid options');
    for (const o of options) {
      if (!o || seen.has(o.name)) throw Error('invalid option');
      seen.add(o.name);
      if (
        ['category', 'topic', 'region', 'format'].includes(o.name) &&
        o.type === 3 &&
        validFilter(o.name, o.value)
      )
        s[o.name] = o.value;
      else if (o.name === 'support' && o.type === 5 && typeof o.value === 'boolean')
        s.support = o.value ? 'yes' : '';
      else if (
        o.name === 'when' &&
        o.type === 3 &&
        typeof o.value === 'string' &&
        Object.hasOwn(periods, o.value)
      )
        s.when = o.value;
      else if (
        o.name === 'deadline' &&
        o.type === 3 &&
        typeof o.value === 'string' &&
        o.value !== '' &&
        Object.hasOwn(deadlines, o.value)
      )
        s.deadline = o.value;
      else throw Error('invalid option');
    }
    assertGeography({ region: s.region || null, format: s.format || null });
    return s;
  }
  if (typeof d.custom_id !== 'string' || d.custom_id.length > 100) throw Error('invalid component');
  const parts = d.custom_id.split('|');
  if (
    parts.length !== stateKeys.length + 3 ||
    parts[0] !== prefix ||
    !/^[1-9]\d{0,4}$/.test(parts.at(-1))
  )
    throw Error('invalid component');
  const action = parts[1];
  const s = Object.fromEntries(
    stateKeys.map((key, n) => {
      const encoded = parts[n + 2];
      if (!/^[0-9a-z]{1,2}$/.test(encoded)) throw Error('invalid component');
      return [key, valuesFor(key)[Number.parseInt(encoded, 36)]];
    }),
  );
  s.page = Number(parts.at(-1));
  if (!validState(s)) throw Error('invalid view');
  assertGeography({ region: s.region || null, format: s.format || null });
  if (d.component_type === 2 && ['prev', 'next', 'support', 'reset'].includes(action)) return s;
  if (d.component_type !== 3 || !Array.isArray(d.values) || d.values.length !== 1)
    throw Error('invalid selection');
  const [value] = d.values;
  if (typeof value !== 'string') throw Error('invalid selection');
  if (action === 'cat' && (value === 'all' || validFilter('category', value))) {
    return { ...s, category: value === 'all' ? '' : value, page: 1 };
  }
  if (action === 'when' && Object.hasOwn(periods, value)) return { ...s, when: value, page: 1 };
  if (action === 'deadline' && (value === 'all' || Object.hasOwn(deadlines, value)))
    return { ...s, deadline: value === 'all' ? '' : value, page: 1 };
  if (action === 'role' && choices.some((o) => o.value === value)) {
    const [key, filter] = value.split(':');
    const next = { ...s, page: 1, [key]: filter };
    assertGeography({ region: next.region || null, format: next.format || null });
    return next;
  }
  throw Error('invalid selection');
}
const row = (...components) => ({ type: 1, components });
const button = (label, custom_id, disabled = false) => ({
  type: 2,
  style: 2,
  label,
  custom_id,
  disabled,
});
const select = (placeholder, custom_id, options) =>
  row({ type: 3, placeholder, custom_id, options });
const webLink = (url) => ({ type: 2, style: 5, label: 'Webで一覧を見る', url: url.href });
function urls(origin, s) {
  const api = new URL('/api/events', origin);
  for (const key of [...roleAxes, 'when', 'deadline'])
    if (s[key]) api.searchParams.set(key, s[key]);
  const offset = (s.page - 1) * SIZE;
  const apiPage = 1 + Math.floor(offset / PAGE_SIZE);
  if (apiPage > 1) api.searchParams.set('page', String(apiPage));
  const web = new URL('/events/', origin);
  web.search = api.search;
  const window = 1 + ((s.page - 1) % MEMBER_WINDOWS);
  api.searchParams.set('window', String(window));
  return { api, web, apiPage, window };
}
function controls(s, web, choices, next) {
  // Use each control's own action ID even when its destination state equals another button's.
  const jump = (key, label, state, disabled = false) => button(label, id(key, state), disabled);
  const rows = [
    select(
      'カテゴリを選ぶ',
      id('cat', s),
      [
        { label: '全カテゴリ', value: 'all' },
        ...Object.entries(categoryLabels).map(([value, label]) => ({ value, label })),
      ].map((o) => ({ ...o, default: o.value === (s.category || 'all') })),
    ),
    select(
      '開催期間を選択',
      id('when', s),
      Object.entries(periods).map(([value, label]) => ({
        value,
        label,
        default: value === s.when,
      })),
    ),
    select(
      '一般募集期限を選択',
      id('deadline', s),
      Object.entries(deadlines).map(([value, label]) => ({
        value: value || 'all',
        label,
        default: value === s.deadline,
      })),
    ),
  ];
  if (choices.length) rows.push(select('自分の興味ロールから選択', id('role', s), choices));
  const supportNext = {
    '': 'yes',
    yes: 'deadline_future',
    deadline_future: 'deadline_passed',
    deadline_passed: '',
  }[s.support];
  rows.push(
    row(
      jump('prev', '前へ', { ...s, page: Math.max(1, s.page - 1) }, s.page === 1),
      jump(
        'next',
        '次へ',
        { ...s, page: Math.min(maxPage, s.page + 1) },
        !next || s.page === maxPage,
      ),
      jump(
        'support',
        {
          yes: '学生支援あり',
          deadline_future: '支援期限前',
          deadline_passed: '支援期限経過',
          '': '支援絞り込み解除',
        }[supportNext],
        {
          ...s,
          support: supportNext,
          page: 1,
        },
      ),
      jump('reset', '絞り込みリセット', blank()),
      webLink(web),
    ),
  );
  return rows;
}
const jst = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Tokyo',
});
const title = (s) =>
  String(s)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/[\\*_`~[\]()<>|]/g, '\\$&')
    .replace(/@/g, '@\u200b');
function field(e, origin) {
  if (
    !validSlug(e?.slug) ||
    typeof e.name !== 'string' ||
    !e.name.trim() ||
    [...e.name].length > 150 ||
    !Object.hasOwn(categoryLabels, e.category)
  )
    throw Error('invalid event');
  const date = jst.format(new Date(e.start_at));
  const phase = Object.hasOwn(statuses, e.event_phase) ? ' · ' + statuses[e.event_phase] : '';
  const at = e.deadline_at ? Date.parse(e.deadline_at) : null;
  const fmt = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const general = Number.isFinite(at)
    ? '一般募集期限：' + fmt.format(at) + (at <= Date.now() ? '（経過）' : '（期限前）')
    : '一般募集期限未確認';
  const registration =
    { open: '募集あり（公式確認時点）', closed: '募集終了・受付対象外', unknown: '募集状況未確認' }[
      e.registration_state
    ] ?? '募集状況未確認';
  const student =
    e.support === 'yes'
      ? '学生支援：' +
        ({
          deadline_future: '期限前（受付中とは限りません）',
          closed: '終了・対象外',
          unknown: '期限・状況未確認',
        }[e.support_state] ?? '期限・状況未確認')
      : '';
  const verifiedAt = e.verified_at ? Date.parse(e.verified_at) : null;
  const checked = Number.isFinite(verifiedAt) ? '公式確認：' + jst.format(verifiedAt) : '';
  const warning =
    e.event_recheck_required === true || e.scholarship_recheck_required === true
      ? '要再確認'
      : e.stale === true
        ? '確認日から時間が経過・再確認推奨'
        : '';
  const freshness = [checked, warning].filter(Boolean).join(' / ');
  // Bound the extra link so five Discord fields stay within the embed size limit.
  // Long/missing/invalid URLs still have an explicit source via the detail link.
  let source = '出典：詳細ページの公式リンク';
  try {
    if (typeof e.url === 'string' && e.url.length <= 250 && officialUrl(e.url) === e.url)
      source = '出典：[公式ページ](<' + e.url + '>)';
  } catch {
    // The trusted Site projection may be older or malformed; do not render an unsafe link.
  }
  return {
    name:
      date +
      ' · ' +
      categoryLabels[e.category] +
      (e.support === 'yes' ? ' · 学生支援あり' : '') +
      phase,
    value:
      '[' +
      title(e.name) +
      '](<' +
      new URL(pathFor(e.slug), origin).href +
      '>)\n' +
      general +
      ' / ' +
      registration +
      (student ? '\n' + student : '') +
      (freshness ? '\n' + freshness : '') +
      '\n' +
      source,
  };
}
export function catalogAction(i, env) {
  const choices = roleChoices(i.member?.roles, env.MEMBER_CATALOG_ROLE_FILTERS);
  const s = readState(i, choices);
  return async (request) => {
    const origin = siteConfigFromEnv(env).url;
    if (!origin) return { content: 'イベント一覧は準備中です。', embeds: [], components: [] };
    const { api, web, apiPage, window } = urls(origin, s);
    const unavailable = {
      content: 'イベント一覧を取得できませんでした。時間をおいて /events をお試しください。',
      embeds: [],
      components: [row(webLink(web))],
    };
    try {
      const response = await request(api.href, {
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return unavailable;
      const result = await response.json();
      if (
        result.page !== apiPage ||
        result.window !== window ||
        !Array.isArray(result.events) ||
        result.events.length > SIZE ||
        new Set(result.events.map((event) => event?.slug)).size !== result.events.length ||
        typeof result.hasNext !== 'boolean' ||
        (result.hasNext && (result.events.length !== SIZE || s.page >= maxPage))
      )
        return unavailable;
      const fields = result.events.map((e) => field(e, origin));
      const filters = [
        periods[s.when],
        s.category ? categoryLabels[s.category] : '全カテゴリ',
        ...['support', 'tag', 'topic', 'region', 'format']
          .filter((k) => s[k])
          .map((k) => labels[k][s[k]]),
        ...(s.deadline ? [deadlines[s.deadline]] : []),
      ];
      return {
        content: '',
        embeds: [
          {
            title: '共有イベント一覧',
            description:
              filters.join(' ／ ') +
              '\n' +
              EDITORIAL_NOTE +
              '\n期限前・募集ありは現在の受付を保証しません。' +
              (fields.length
                ? ''
                : '\nこのページに該当するイベントはありません。絞り込みや期間を変えてみてください。'),
            fields,
            footer: { text: 'ページ ' + s.page + ' · 公開許可済みの情報のみ' },
          },
        ],
        components: controls(s, web, choices, result.hasNext),
      };
    } catch {
      return unavailable;
    }
  };
}
