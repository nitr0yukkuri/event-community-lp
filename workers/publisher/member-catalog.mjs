import { categoryLabels, validSlug } from '../../shared/catalog/domain.mjs';
import { TAGS } from '../../shared/catalog/taxonomy.mjs';
import { searchProperties } from '../../shared/search/contract.mjs';
import { MAX_PAGE, PAGE_SIZE, pathFor, statuses } from '../../shared/site/catalog/constants.mjs';
import { siteConfigFromEnv } from '../../shared/site/seo.mjs';

// The site API owns filtering, publication/consent checks and the catalog feature gate.
// The smaller Discord page is a window into one public API page; it is never a DB query.
export const SIZE = 5;
const maxPage = (MAX_PAGE * PAGE_SIZE) / SIZE;
const prefix = 'evlist1';
const blank = () => ({ category: '', support: '', when: 'upcoming', tag: '', region: '', page: 1 });
const roleAxes = ['category', 'support', 'tag', 'region'];
function validFilter(key, value) {
  return (
    roleAxes.includes(key) &&
    (key === 'support' ? value === 'yes' : searchProperties[key].enum.includes(value))
  );
}
function validState(s) {
  return (
    roleAxes.every((k) => s[k] === '' || validFilter(k, s[k])) &&
    ['all', 'upcoming'].includes(s.when) &&
    Number.isSafeInteger(s.page) &&
    s.page >= 1 &&
    s.page <= maxPage
  );
}
const labels = {
  support: { yes: '学生支援あり' },
  category: categoryLabels,
  tag: TAGS,
  region: { kansai: '関西' },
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
    if (pair.length !== 2 || !validFilter(...pair)) continue;
    result.set(spec, { label: labels[pair[0]][pair[1]], value: spec });
  }
  return [...result.values()];
}
function id(action, s) {
  return [prefix, action, s.category, s.support, s.when, s.tag, s.region, s.page].join('|');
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
      if (o.name === 'category' && o.type === 3 && validFilter('category', o.value))
        s.category = o.value;
      else if (o.name === 'support' && o.type === 5 && typeof o.value === 'boolean')
        s.support = o.value ? 'yes' : '';
      else if (o.name === 'when' && o.type === 3 && ['all', 'upcoming'].includes(o.value))
        s.when = o.value;
      else throw Error('invalid option');
    }
    return s;
  }
  if (typeof d.custom_id !== 'string' || d.custom_id.length > 100) throw Error('invalid component');
  const parts = d.custom_id.split('|');
  if (parts.length !== 8 || parts[0] !== prefix || !/^[1-9]\d{0,4}$/.test(parts[7]))
    throw Error('invalid component');
  const [, action, category, support, when, tag, region, page] = parts;
  const s = { category, support, when, tag, region, page: Number(page) };
  if (!validState(s)) throw Error('invalid view');
  if (d.component_type === 2 && ['prev', 'next', 'support', 'time', 'reset'].includes(action))
    return s;
  if (d.component_type !== 3 || !Array.isArray(d.values) || d.values.length !== 1)
    throw Error('invalid selection');
  const [value] = d.values;
  if (action === 'cat' && (value === 'all' || validFilter('category', value))) {
    return { ...s, category: value === 'all' ? '' : value, page: 1 };
  }
  if (action === 'role' && choices.some((o) => o.value === value)) {
    const [key, filter] = value.split(':');
    return { ...blank(), when, [key]: filter };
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
  for (const key of [...roleAxes, 'when']) if (s[key]) api.searchParams.set(key, s[key]);
  const offset = (s.page - 1) * SIZE;
  const apiPage = 1 + Math.floor(offset / PAGE_SIZE);
  if (apiPage > 1) api.searchParams.set('page', String(apiPage));
  const web = new URL('/events/', origin);
  web.search = api.search;
  return { api, web, apiPage, offset: offset % PAGE_SIZE };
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
    row(
      jump('prev', '前へ', { ...s, page: Math.max(1, s.page - 1) }, s.page === 1),
      jump(
        'next',
        '次へ',
        { ...s, page: Math.min(maxPage, s.page + 1) },
        !next || s.page === maxPage,
      ),
      jump('support', s.support ? '支援の絞り込みを解除' : '学生支援あり', {
        ...s,
        support: s.support ? '' : 'yes',
        page: 1,
      }),
      jump('time', s.when === 'all' ? '開催予定のみ' : '過去も含める', {
        ...s,
        when: s.when === 'all' ? 'upcoming' : 'all',
        page: 1,
      }),
    ),
  ];
  if (choices.length) rows.push(select('自分の興味ロールから選ぶ', id('role', s), choices));
  rows.push(row(jump('reset', '絞り込みをリセット', blank()), webLink(web)));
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
    e.name.length > 150 ||
    !Object.hasOwn(categoryLabels, e.category)
  )
    throw Error('invalid event');
  const date = jst.format(new Date(e.start_at));
  const phase = ['postponed', 'cancelled', 'completed'].includes(e.event_phase)
    ? ' · ' + statuses[e.event_phase]
    : '';
  return {
    name:
      date +
      ' · ' +
      categoryLabels[e.category] +
      (e.support === 'yes' ? ' · 学生支援あり' : '') +
      phase,
    value: '[' + title(e.name) + '](<' + new URL(pathFor(e.slug), origin).href + '>)',
  };
}
export function catalogAction(i, env) {
  const choices = roleChoices(i.member?.roles, env.MEMBER_CATALOG_ROLE_FILTERS);
  const s = readState(i, choices);
  return async (request) => {
    const origin = siteConfigFromEnv(env).url;
    if (!origin) return { content: 'イベント一覧は準備中です。', embeds: [], components: [] };
    const { api, web, apiPage, offset } = urls(origin, s);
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
        !Array.isArray(result.events) ||
        result.events.length > PAGE_SIZE ||
        typeof result.hasNext !== 'boolean'
      )
        return unavailable;
      const fields = result.events.slice(offset, offset + SIZE).map((e) => field(e, origin));
      const filters = [
        s.when === 'all' ? '過去を含む' : '開催予定',
        s.category ? categoryLabels[s.category] : '全カテゴリ',
        ...['support', 'tag', 'region'].filter((k) => s[k]).map((k) => labels[k][s[k]]),
      ];
      return {
        content: '',
        embeds: [
          {
            title: '共有イベント一覧',
            description:
              filters.join(' ／ ') +
              (fields.length
                ? ''
                : '\nこのページに該当するイベントはありません。絞り込みや期間を変えてみてください。'),
            fields,
            footer: { text: 'ページ ' + s.page + ' · サーバーで共有された公開済みの情報のみ' },
          },
        ],
        components: controls(
          s,
          web,
          choices,
          offset + SIZE < result.events.length || result.hasNext,
        ),
      };
    } catch {
      return unavailable;
    }
  };
}
