import { FACET_LABELS } from '../../catalog/facets.mjs';
import { categoryLabels, PREFECTURES } from '../../catalog/domain.mjs';
import { formats, statuses, registration, pathFor, SITE, value, localTime } from './constants.mjs';
import { escapeHtml as esc } from '../html.mjs';
import { TAGS, AUDIENCES } from '../../catalog/taxonomy.mjs';
import { categoryRoutes } from '../routes.mjs';
import { categoryContent, guidePath } from '../editorial.mjs';

// Read the source's calendar fields without converting the event to the viewer's
// timezone. Preserve the authoritative UTC instant and original offset on <time>.
function calendarParts(original) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/.exec(
    original,
  );
  if (!m) return null;
  const [, year, month, day, clock, seconds, offset] = m;
  const weekday = '日月火水木金土'[
    new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay()
  ];
  return {
    year,
    month: Number(month),
    day: Number(day),
    weekday,
    clock: clock + (seconds && seconds !== '00' ? ':' + seconds : ''),
    offset,
  };
}

function displayTime(
  original,
  utc,
  { includeDate = true, relativeYear = null, japan = false } = {},
) {
  const d = calendarParts(original);
  if (!d || !utc) return localTime(original, utc);
  const zone =
    japan && d.offset === '+09:00'
      ? 'JST'
      : d.offset === 'Z' || d.offset === '+00:00'
        ? 'UTC'
        : 'UTC' + d.offset;
  const date = includeDate
    ? (d.year === relativeYear ? '' : d.year + '年') +
      d.month +
      '/' +
      d.day +
      '(' +
      d.weekday +
      ') '
    : '';
  return (
    '<time datetime="' +
    esc(utc) +
    '" title="' +
    esc(original) +
    '">' +
    esc(date + d.clock + ' ' + zone) +
    '</time>'
  );
}

// Show a deadline as approaching only when its timestamp and current event state are
// trustworthy. This does not imply the organizer is still accepting applications.
const DAY = 86400000;
export function approachingDeadline(e, now) {
  if (
    e.stale ||
    e.event_recheck_required ||
    e.registration_state === 'closed' ||
    ['cancelled', 'completed', 'postponed'].includes(e.event_phase ?? e.event_status)
  )
    return null;
  const remaining = Date.parse(e.deadline_at) - now;
  return remaining > 0 && remaining <= 7 * DAY ? Math.ceil(remaining / DAY) : null;
}
export function card(e, now = Date.now()) {
  const approaching = approachingDeadline(e, now);
  const date = calendarParts(e.start);
  const region = e.address_region;
  const firstLocationToken = (e.location ?? '').trim().split(/[・·、,\s／/]+/, 1)[0];
  const regionAlreadyShown =
    firstLocationToken === region ||
    (e.address_country === 'JP' &&
      PREFECTURES.includes(region) &&
      firstLocationToken === region.replace(/[都府県]$/, ''));
  const place = [
    region && e.address_country && e.format !== 'online' && !regionAlreadyShown ? region : null,
    e.location,
    formats[e.format] ?? '開催形式未確認',
  ]
    .filter(Boolean)
    .join(' · ');
  const topicTags = e.tags.map((t) => TAGS[t]).filter(Boolean);
  const support =
    e.support === 'yes'
      ? '<span class="support-badge' +
        (e.support_state === 'closed' ? ' support-closed' : '') +
        '">学生支援あり</span><span>' +
        esc(
          {
            deadline_future: '支援期限前（受付は公式情報で確認）',
            closed: '支援終了・受付対象外',
            unknown: '支援期限未確認',
          }[e.support_state] ?? '支援期限・状況未確認',
        ) +
        '</span>'
      : '';
  const reg =
    e.registration_state === 'unknown'
      ? '募集状況未確認'
      : (registration[e.registration_state] ?? '募集状況未確認');
  const phase = statuses[e.event_phase ?? e.event_status] ?? '開催状況未確認';
  const warning =
    e.event_recheck_required || e.scholarship_recheck_required
      ? '公式情報の再確認が必要です。'
      : e.stale
        ? '公式情報の確認から時間が経過しています。'
        : '';
  return (
    '<article class="event-card" data-category="' +
    esc(e.category) +
    '"><a class="event-row" href="' +
    pathFor(e.slug) +
    '">' +
    '<div class="event-date"><time datetime="' +
    esc(e.start_at) +
    '">' +
    (date
      ? '<span>' +
        date.month +
        '月</span><strong>' +
        date.day +
        '<span>日</span></strong><span class="event-weekday">' +
        esc(date.weekday) +
        '曜日</span><span>' +
        esc(date.year) +
        '年</span>'
      : '<strong>—</strong><span>日程未確認</span>') +
    '</time><span class="event-art" aria-hidden="true"></span></div><div class="event-copy"><div class="event-kicker"><span>' +
    esc(categoryLabels[e.category]) +
    '</span><span>' +
    esc(phase) +
    '</span>' +
    (approaching === null
      ? ''
      : '<span class="deadline-badge">一般募集期限まで' +
        (approaching === 1 ? '24時間以内' : approaching + '日以内') +
        '</span>') +
    '</div><h2>' +
    esc(e.name) +
    '</h2>' +
    (e.organizer ? '<p class="event-organizer">' + esc(e.organizer) + '</p>' : '') +
    '<p class="event-meta">' +
    esc(place) +
    ' · ' +
    esc(e.fee_kind === 'free' ? '無料' : e.fee_kind === 'paid' ? '有料' : '参加費未確認') +
    ' <span class="event-start">' +
    displayTime(e.start, e.start_at, { includeDate: !date, japan: e.address_country === 'JP' }) +
    '</span></p>' +
    (topicTags.length
      ? '<p class="event-topics">' +
        topicTags
          .slice(0, 3)
          .map((t) => '<span>' + esc(t) + '</span>')
          .join('') +
        (topicTags.length > 3 ? '<span>他' + (topicTags.length - 3) + '件（詳細へ）</span>' : '') +
        '</p>'
      : '') +
    '<div class="event-status-line"><span>募集期限 <strong>' +
    displayTime(e.deadline, e.deadline_at, {
      relativeYear: date?.year,
      japan: e.address_country === 'JP',
    }) +
    '</strong></span><span class="registration-status"' +
    (e.registration_state === 'open' ? ' data-open' : '') +
    '>' +
    esc(reg) +
    '</span></div>' +
    (support ? '<div class="event-status-line">' + support + '</div>' : '') +
    (warning ? '<p class="warning">' + esc(warning) + '</p>' : '') +
    '</div><span class="row-arrow" aria-hidden="true">→</span></a></article>'
  );
}
export function tagMarkup(e) {
  return (
    '<p class="tags">' +
    [
      ...e.tags.map((t) => TAGS[t]),
      ...(e.fee_kind === 'free' ? ['無料'] : []),
      ...(e.networking === 'yes' ? ['懇親会あり'] : []),
      ...e.audiences.map((t) => AUDIENCES[t]),
    ]
      .map((t) => '<span>' + esc(t) + '</span>')
      .join('') +
    '</p>'
  );
}
const queryLink = (p) => '/events/' + (p.size ? '?' + esc(p.toString()) : '');
export function listNav(opts, params) {
  const entries = [
    ['すべて', null, false],
    ['カンファレンス', 'conference', false],
    ['ハッカソン', 'hackathon', false],
    ['勉強会・LT', 'meetup', false],
    ['その他', 'other', false],
    ['学生支援', null, true],
  ];
  return (
    '<nav class="filters" aria-label="イベントの種類と学生支援">' +
    entries
      .map(([label, category, support]) => {
        const p = new URLSearchParams(params);
        if (support) {
          if (opts.support) p.delete('support');
          else p.set('support', 'yes');
        } else {
          if (category) p.set('category', category);
          else p.delete('category');
        }
        const active = support ? Boolean(opts.support) : opts.category === category;
        return (
          '<a' +
          (active ? ' aria-current="true"' : '') +
          ' href="' +
          queryLink(p) +
          '">' +
          label +
          (support && active ? '（解除）' : '') +
          '</a>'
        );
      })
      .join('') +
    '</nav>'
  );
}
// Keep these short links on the existing server-side query contract. Changing
// a sort or deadline only replaces that condition; queryFor already resets page.
export function listOrder(opts, params) {
  const links = (key, entries, current) =>
    entries
      .map(([value, label]) => {
        const p = new URLSearchParams(params);
        p.delete('page');
        if (value === null || (key === 'sort' && value === 'date')) p.delete(key);
        else p.set(key, value);
        return (
          '<a' +
          (current === value ? ' aria-current="true"' : '') +
          ' href="' +
          queryLink(p) +
          '">' +
          label +
          '</a>'
        );
      })
      .join('');
  return (
    '<details class="list-order-details"' +
    (opts.deadline || opts.sort !== 'date' ? ' open' : '') +
    '><summary>募集期限・並び順</summary><div class="list-order"><nav aria-label="一般募集期限"><span>募集期限</span>' +
    links(
      'deadline',
      [
        [null, 'すべて'],
        ['future', '期限前'],
        ['passed', '期限経過'],
        ['unknown', '期限未確認'],
      ],
      opts.deadline,
    ) +
    '</nav><nav aria-label="並び順"><span>並び順</span>' +
    links(
      'sort',
      [
        ['date', '開催日順'],
        ['new', '新着順'],
        ['deadline', '募集期限順'],
      ],
      opts.sort,
    ) +
    '</nav></div></details>'
  );
}
export function filterForm(opts, params, { expanded = false } = {}) {
  const hidden = [...params]
    .filter(
      ([k]) =>
        ![
          'q',
          'when',
          'deadline',
          'support',
          'travelSupport',
          'lodgingSupport',
          'region',
          'topic',
          'format',
          'country',
          'prefecture',
        ].includes(k),
    )
    .map(([k, v]) => '<input type="hidden" name="' + esc(k) + '" value="' + esc(v) + '">')
    .join('');
  const selectFacet = (key, name, labels) =>
    '<label class="filter-label" for="' +
    key +
    '">' +
    name +
    '<select id="' +
    key +
    '" name="' +
    key +
    '">' +
    [['', name + '：指定なし'], ...Object.entries(labels)]
      .map(
        ([v, label]) =>
          '<option value="' +
          esc(v) +
          '"' +
          ((opts[key] ?? '') === v ? ' selected' : '') +
          '>' +
          esc(label) +
          '</option>',
      )
      .join('') +
    '</select></label>';
  return (
    '<form class="search-form" action="/events/" method="get"><div class="manual-query"><label for="query">キーワードで探す<input id="query" name="q" type="search" maxlength="80" value="' +
    esc(opts.q ?? '') +
    '" placeholder="イベント名・主催者"></label><button type="submit">検索</button></div>' +
    hidden +
    '<details class="filter-details"' +
    (expanded ? ' open' : '') +
    '><summary>地域・技術・募集期限などの条件</summary><div class="filter-grid">' +
    selectFacet('country', '対象国', { JP: '日本（確認済み）' }) +
    selectFacet('region', '開催地域', FACET_LABELS.region) +
    selectFacet('prefecture', '都道府県', Object.fromEntries(PREFECTURES.map((p) => [p, p]))) +
    selectFacet('topic', '技術領域', FACET_LABELS.topic) +
    selectFacet('format', '開催形式', formats) +
    '<label class="filter-label" for="when">開催期間<select id="when" name="when"><option value="upcoming"' +
    (opts.when === 'upcoming' ? ' selected' : '') +
    '>開催予定</option><option value="past"' +
    (opts.when === 'past' ? ' selected' : '') +
    '>過去（中止・終了未確認を含む）</option><option value="completed"' +
    (opts.when === 'completed' ? ' selected' : '') +
    '>開催終了</option><option value="all"' +
    (opts.when === 'all' ? ' selected' : '') +
    '>すべて</option></select></label><label class="filter-label" for="deadline">一般募集期限<select id="deadline" name="deadline">' +
    [
      ['', '一般募集期限：指定なし'],
      ['future', '一般募集期限前（受付中とは限りません）'],
      ['passed', '一般募集期限経過'],
      ['unknown', '一般募集期限未確認'],
    ]
      .map(
        ([v, label]) =>
          '<option value="' +
          v +
          '"' +
          ((opts.deadline ?? '') === v ? ' selected' : '') +
          '>' +
          label +
          '</option>',
      )
      .join('') +
    '</select></label><label class="filter-label" for="support-filter">学生支援<select id="support-filter" name="support">' +
    [
      ['', '学生支援：指定なし'],
      ['yes', '学生支援あり'],
      ['deadline_future', '学生支援期限前（受付中とは限りません）'],
      ['deadline_passed', '学生支援期限経過（全て確認済み）'],
    ]
      .map(
        ([v, label]) =>
          '<option value="' +
          v +
          '"' +
          ((opts.support === true ? 'yes' : opts.support || '') === v ? ' selected' : '') +
          '>' +
          label +
          '</option>',
      )
      .join('') +
    '</select></label></div>' +
    geographyFormNotice() +
    '<div class="support-options"><label class="support-option"><input type="checkbox" name="travelSupport" value="true"' +
    (opts.travelSupport ? ' checked' : '') +
    '>交通費支援あり（学生向け）</label><label class="support-option"><input type="checkbox" name="lodgingSupport" value="true"' +
    (opts.lodgingSupport ? ' checked' : '') +
    '>宿泊費支援あり（学生向け）</label></div><button class="apply-filters" type="submit">絞り込みを適用</button></details></form>'
  );
}
export function geographyFormNotice(conflicts = []) {
  const guidance = {
    'online-venue':
      'オンライン専用と現地開催の地域・都道府県は同時に指定できません。開催形式を現地・ハイブリッドに変えるか、地域と都道府県を指定なしにしてください。',
    'overseas-japan':
      '海外と日本の対象国・都道府県は同時に指定できません。海外で検索する場合は対象国と都道府県を指定なしにしてください。',
    'prefecture-region':
      '地域と都道府県が一致していません。どちらかを変更するか指定なしにしてください。',
  };
  return conflicts.length
    ? '<section role="alert"><p class="warning">検索条件が矛盾しています。入力は保持しました。条件は変更していません。</p><ul>' +
        conflicts
          .map((issue) => '<li>' + esc(guidance[issue] ?? '開催地域をご確認ください。') + '</li>')
          .join('') +
        '</ul></section>'
    : '<p class="small">地域・都道府県は国と会場を確認できた現地・ハイブリッド開催のみ。海外を選ぶ場合は対象国・都道府県を指定なしに、オンライン専用の場合は地域・都道府県を指定なしにしてください。</p>';
}
export const queryNames = {
  category: '種類',
  support: '学生支援',
  deadline: '一般募集期限',
  when: '開催期間',
  region: '地域',
  format: '開催形式',
  tag: '技術分野',
  topic: '技術領域',
  audience: '参加対象',
  fee: '参加費',
  networking: '懇親会',
  q: '検索語',
  sort: '並び順',
  country: '対象国',
  prefecture: '都道府県',
  travelSupport: '交通費支援（学生向け）',
  lodgingSupport: '宿泊費支援（学生向け）',
  vocationalEligible: '専門学生の支援対象',
  startDate: '開催日（以降）',
  endDate: '開催日（この日より前）',
};
export function queryValue(key, val) {
  if (key === 'region' || key === 'topic') return FACET_LABELS[key][val] ?? val;
  if (key === 'vocationalEligible' && val === 'true') return '支援対象';
  const labels = {
    ...categoryLabels,
    ...formats,
    ...TAGS,
    ...AUDIENCES,
    kansai: '関西',
    JP: '日本',
    yes: 'あり',
    true: 'あり',
    free: '無料',
    paid: '有料',
    deadline_future: '応募期限前（受付中とは限りません）',
    deadline_passed: '全応募期限経過（確認済み）',
    future: '期限前（受付中とは限りません）',
    passed: '期限経過',
    unknown: '期限未確認',
    completed: '開催終了',
    upcoming: '開催予定',
    past: '過去',
    all: 'すべて',
    date: '開催日順',
    new: '新着順',
    deadline: '募集期限順',
  };
  return labels[val] ?? val;
}
export function activeFilters(params) {
  const entries = [...params].filter(
    ([k, v]) => queryNames[k] && !(k === 'when' && v === 'upcoming'),
  );
  if (!entries.length) return '';
  return (
    '<section class="active-filters" aria-label="現在の検索条件"><h2>現在の検索条件</h2><ul>' +
    entries
      .map(([key, val]) => {
        const p = new URLSearchParams(params);
        p.delete(key);
        const text = queryNames[key] + '：' + queryValue(key, val);
        return (
          '<li><a href="' +
          queryLink(p) +
          '" aria-label="' +
          esc(text) +
          'を解除">' +
          esc(text) +
          ' <span aria-hidden="true">×</span></a></li>'
        );
      })
      .join('') +
    '</ul><a href="/events/">条件をすべて解除</a></section>'
  );
}
export function categoryIndex(env, path, rows) {
  if (path === '/events/') return rows.length > 0;
  const allow = (env.CATALOG_INDEX_CATEGORIES ?? '').split(',').map((x) => x.trim());
  return Object.hasOwn(categoryRoutes, path) && allow.includes(path) && rows.length >= 3;
}
// Category explanation shown on the unfiltered category page only (not on filtered or paginated
// URLs, so the same text is not repeated across many near-duplicate pages). Removed in d20b09e
// (2026-12-10), restored afterwards.
export function editorialSection(path) {
  const e = categoryContent[path];
  return e
    ? '<section class="editorial-note"><h2>' +
        esc(e.heading) +
        '</h2><p>' +
        esc(e.text) +
        '</p><p><a href="' +
        guidePath(e.guide) +
        '">詳しい探し方・確認手順</a> ／ <a href="/about/">掲載方針</a></p></section>'
    : '';
}
export const crumbsFor = (title, path) => [
  { name: SITE, path: '/' },
  ...(path !== '/events/' && path.startsWith('/events/')
    ? [{ name: '技術イベント一覧', path: '/events/' }]
    : []),
  { name: title, path },
];
export function programMarkup(e) {
  const warning = e.scholarship_recheck_required
    ? '<p role="status">学生支援の公式情報に再確認が必要な項目があります。最新条件は公式要項をご確認ください。</p>'
    : '';
  return (
    warning +
    (e.scholarship_programs.length
      ? '<section><h2>個別の学生支援制度</h2>' +
        e.scholarship_programs
          .map(
            (p) =>
              '<article class="event-card"><h3>' +
              esc(p.name) +
              '</h3><p>提供者：' +
              value(p.provider) +
              '</p><p>対象：' +
              value(p.eligibility) +
              '</p><p>内容：' +
              value(p.benefits) +
              '</p><p>交通費支援：' +
              value({ yes: 'あり', no: 'なし', unknown: '未確認' }[p.travel_support]) +
              ' ／ 宿泊費支援：' +
              value({ yes: 'あり', no: 'なし', unknown: '未確認' }[p.lodging_support]) +
              ' ／ 参加費支援：' +
              value({ yes: 'あり', no: 'なし', unknown: '未確認' }[p.ticket_support]) +
              ' ／ 専門学生：' +
              value({ yes: '対象', no: '対象外', unknown: '未確認' }[p.vocational_eligible]) +
              '</p><p>応募期限：' +
              localTime(p.deadline, p.deadline_at) +
              '</p><a href="' +
              esc(p.url) +
              '" rel="noopener noreferrer">公式支援要項</a></article>',
          )
          .join('') +
        '</section>'
      : e.support === 'yes'
        ? '<p>個別制度への紐付けは未確認です。複数の支援条件を同時に満たすとは限りません。</p>'
        : '')
  );
}
export function discordCTA(invite) {
  return invite
    ? '<aside class="discord-cta"><h2>最新のイベント情報はDiscordで。</h2><p>新着イベントの共有や、参加者同士の交流はコミュニティへ。公式の参加申し込みは各イベントページで確認できます。</p><a class="cta" href="' +
        esc(invite) +
        '" rel="noopener noreferrer">Discordコミュニティに参加する</a></aside>'
    : '';
}
