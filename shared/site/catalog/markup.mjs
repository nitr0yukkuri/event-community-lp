import { FACET_LABELS } from '../../catalog/facets.mjs';
import { categoryLabels, PREFECTURES } from '../../catalog/domain.mjs';
import { formats, statuses, pathFor, SITE, value, localTime } from './constants.mjs';
import { escapeHtml as esc } from '../html.mjs';
import { TAGS, AUDIENCES } from '../../catalog/taxonomy.mjs';
import { categoryRoutes } from '../routes.mjs';
import { categoryContent, guidePath } from '../editorial.mjs';

// The list uses one display zone; the original instant and offset remain on the detail page.
const dateJst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
});
function calendarDate(value, now) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return '日程未確認';
  const parts = Object.fromEntries(dateJst.formatToParts(at).map((p) => [p.type, p.value]));
  const year = dateJst.formatToParts(now).find((p) => p.type === 'year')?.value;
  return (
    (parts.year === year ? '' : parts.year + '/') +
    parts.month +
    '/' +
    parts.day +
    ' (' +
    parts.weekday +
    ') JST'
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
  const phase = e.event_phase ?? e.event_status;
  const exceptional = ['cancelled', 'completed', 'postponed', 'ongoing'].includes(phase)
    ? statuses[phase]
    : null;
  const needsCheck = e.event_recheck_required || e.scholarship_recheck_required || e.stale;
  const location =
    e.format === 'online'
      ? formats.online
      : e.address_region || e.location || formats[e.format] || null;
  const attributes = [
    categoryLabels[e.category],
    location,
    ...(e.format === 'hybrid' && location !== formats.hybrid ? [formats.hybrid] : []),
    e.organizer,
  ].filter(Boolean);
  return (
    '<article class="event-card"><a class="event-row" href="' +
    pathFor(e.slug) +
    '"><div class="event-timing"><span class="event-date"><time datetime="' +
    esc(e.start_at) +
    '" title="' +
    esc(e.start) +
    '">' +
    esc(calendarDate(e.start_at, now)) +
    '</time></span>' +
    (approaching === null
      ? ''
      : '<span class="deadline-badge">締切まで' +
        (approaching === 1 ? '24時間以内' : approaching + '日以内') +
        '</span>') +
    '</div><div class="event-copy"><h2>' +
    esc(e.name) +
    '</h2><p class="event-kicker">' +
    attributes.map((attribute) => '<span>' + esc(attribute) + '</span>').join('') +
    '</p>' +
    (exceptional || needsCheck
      ? '<div class="event-state-line">' +
        (exceptional ? '<span class="event-state">' + esc(exceptional) + '</span>' : '') +
        (needsCheck
          ? '<span class="event-state" title="公式情報の再確認が必要です。">要確認</span>'
          : '') +
        '</div>'
      : '') +
    '</div></a></article>'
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
// The keyword-only entry reuses the GET contract and keeps all other current filters.
export function keywordSearch(opts, params) {
  const hidden = [...params]
    .filter(([k]) => k !== 'q' && k !== 'page')
    .map(([k, v]) => '<input type="hidden" name="' + esc(k) + '" value="' + esc(v) + '">')
    .join('');
  return (
    '<form class="catalog-primary-search" method="get" action="/events/">' +
    '<div class="catalog-search-line"><label class="sr-only" for="primary-query">キーワードで探す</label><input id="primary-query" name="q" type="search" maxlength="80" value="' +
    esc(opts.q ?? '') +
    '" placeholder="イベント名・主催者を検索">' +
    hidden +
    '<button type="submit">検索</button></div></form>'
  );
}
export function filterForm(
  opts,
  params,
  { expanded = false, inline = false, showQuery = true } = {},
) {
  const hidden = [...params]
    .filter(
      ([k]) =>
        ![
          ...(showQuery ? ['q'] : []),
          ...(inline ? ['sort'] : []),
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
    '<form class="search-form" action="/events/" method="get">' +
    (showQuery
      ? '<div class="manual-query"><label for="query">キーワードで探す<input id="query" name="q" type="search" maxlength="80" value="' +
        esc(opts.q ?? '') +
        '" placeholder="イベント名・主催者"></label><button type="submit">検索</button></div>'
      : '') +
    hidden +
    (inline
      ? '<div class="filter-fields">'
      : '<details class="filter-details"' +
        (expanded ? ' open' : '') +
        '><summary>地域・技術・募集期限などの条件</summary>') +
    '<div class="filter-grid">' +
    selectFacet('country', '対象国', { JP: '日本（確認済み）' }) +
    selectFacet('region', '開催地域', FACET_LABELS.region) +
    selectFacet('prefecture', '都道府県', Object.fromEntries(PREFECTURES.map((p) => [p, p]))) +
    selectFacet('topic', '技術領域', FACET_LABELS.topic) +
    selectFacet('format', '開催形式', formats) +
    (inline
      ? selectFacet('sort', '並び順', { date: '開催日順', new: '新着順', deadline: '募集期限順' })
      : '') +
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
    '>宿泊費支援あり（学生向け）</label></div><button class="apply-filters" type="submit">絞り込みを適用</button>' +
    (inline ? '</div>' : '</details>') +
    '</form>'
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
