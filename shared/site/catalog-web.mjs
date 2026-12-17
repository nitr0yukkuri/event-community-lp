import { changeLabels } from '../catalog/changes.mjs';
import { intentQuery } from '../search/intent.mjs';
import { interpretWithLlm } from '../search/llm-intent.mjs';
import { jstDate } from '../search/contract.mjs';
import { categoryContent, guidePath } from './editorial.mjs';
import { PREFECTURES, assertGeography, categoryLabels, validSlug } from '../catalog/domain.mjs';
import { TAGS, AUDIENCES } from '../catalog/taxonomy.mjs';
import { catalog } from '../catalog/repository.mjs';
import { SITE_NAME, staticRoutes } from './seo.mjs';
import { siteConfigForRequest } from './runtime-config.mjs';
import { escapeHtml as esc, renderPage } from './html.mjs';
const SITE = SITE_NAME;
const PAGE_SIZE = 30;
const CATEGORIES = Object.keys(categoryLabels);
const statuses = {
  scheduled: '開催予定',
  postponed: '延期',
  cancelled: '中止',
  completed: '開催終了',
  ongoing: '開催中',
  started_unknown: '開始時刻経過（終了未確認）',
};
const registration = {
  open: '募集あり（公式情報確認時点）',
  closed: '募集終了・受付対象外',
  unknown: '未確認',
};
const formats = { online: 'オンライン', offline: '現地開催', hybrid: 'ハイブリッド' };
function headers(type = 'text/html; charset=utf-8', index = false) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    ...(!index ? { 'X-Robots-Tag': 'noindex, follow' } : {}),
  };
}
function html(body, { status = 200, index = false } = {}) {
  return new Response(body, { status, headers: headers(undefined, index) });
}
function errorPage(status, message) {
  return html(
    renderPage({
      title: message,
      description: message,
      eventHref: '/#events',
      content:
        '<h1>' +
        esc(message) +
        '</h1>' +
        (status === 503
          ? '<p>時間をおいて再度お試しください。</p><p><a href="/events/">イベント一覧を開き直す</a> ／ <a href="/">トップへ戻る</a></p>'
          : '<p><a href="/">トップへ戻る</a></p>'),
    }),
    { status },
  );
}
const pathFor = (slug) => '/events/' + slug + '/';
const localTime = (original, utc) =>
  original && utc
    ? '<time datetime="' + esc(utc) + '">' + esc(original.replace('T', ' ')) + '</time>'
    : '未確認';
const value = (x) => (x ? esc(x) : '未確認');
const detailIndexable = (e) => Boolean(e.description);
function card(e) {
  const date = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(e.start);
  const meta = [
    categoryLabels[e.category],
    formats[e.format] ?? '開催形式未確認',
    e.location,
    e.fee_kind === 'free' ? '無料' : e.fee_kind === 'paid' ? '有料' : '参加費未確認',
    e.support === 'yes' ? '学生支援あり' : null,
    statuses[e.event_phase ?? e.event_status],
    e.registration_state === 'unknown'
      ? '募集状況未確認'
      : (registration[e.registration_state] ?? '募集状況未確認'),
    e.start ? '開始：' + e.start.replace('T', ' ') : null,
  ].filter(Boolean);
  return (
    '<article class="event-card"><a class="event-row" href="' +
    pathFor(e.slug) +
    '"><div class="event-date">' +
    (date ? esc(date[1]) + '年 ' + Number(date[2]) + '月' : '') +
    '<strong>' +
    (date ? Number(date[3]) : '—') +
    '</strong>' +
    (date ? esc(date[4]) : '') +
    '</div><div><h2>' +
    esc(e.name) +
    '</h2><p>' +
    esc(meta.join(' · ')) +
    '</p>' +
    (e.event_recheck_required || e.scholarship_recheck_required
      ? '<p class="warning">公式情報の再確認が必要です。</p>'
      : '') +
    '</div></a></article>'
  );
}
function tagMarkup(e) {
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
const tracking = (k) => /^utm_/i.test(k) || ['gclid', 'fbclid'].includes(k.toLowerCase());
const canonicalPath = (p) => (p.endsWith('/') ? p : p + '/');
const baseQuery = (url) =>
  new URLSearchParams(
    [...url.searchParams].filter(([k]) => !tracking(k)).sort(([a], [b]) => a.localeCompare(b)),
  );
const categoryRoutes = {
  '/conferences/': { category: 'conference' },
  '/hackathons/': { category: 'hackathon' },
  '/meetups/': { category: 'meetup' },
  '/scholarships/': { support: true },
  '/events/kansai/': { region: 'kansai' },
  '/events/online/': { format: 'online' },
};
function listOptions(url, fixed = {}) {
  const p = baseQuery(url);
  if ([...p.keys()].some((k) => p.getAll(k).length !== 1)) return null;
  for (const [k, v] of [...p]) if (v === '') p.delete(k);
  const keys = [
    'category',
    'support',
    'when',
    'page',
    'region',
    'format',
    'tag',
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
  const supportOnly =
    p.get('support') === 'deadline_future'
      ? 'deadline_future'
      : (fixed.support ?? p.get('support') === 'yes');
  const when = p.get('when') ?? 'upcoming';
  const pageNum = p.get('page') ?? '1';
  if (
    (category !== null && !CATEGORIES.includes(category)) ||
    !['upcoming', 'past', 'all'].includes(when) ||
    !/^[1-9]\d{0,3}$/.test(pageNum) ||
    Number(pageNum) > 1000 ||
    (p.has('support') && !['yes', 'deadline_future'].includes(p.get('support')))
  )
    return null;
  const region = fixed.region ?? p.get('region'),
    format = fixed.format ?? p.get('format'),
    tag = p.get('tag'),
    audience = p.get('audience'),
    fee = p.get('fee'),
    networking = p.get('networking'),
    q = p.get('q'),
    sort = p.get('sort') ?? 'date';
  if (
    (region !== null && region !== 'kansai') ||
    (format !== null && !['online', 'offline', 'hybrid'].includes(format)) ||
    (tag !== null && !Object.hasOwn(TAGS, tag)) ||
    (audience !== null && !Object.hasOwn(AUDIENCES, audience)) ||
    (fee !== null && !['free', 'paid'].includes(fee)) ||
    (networking !== null && networking !== 'yes') ||
    (q !== null && (!q.trim() || q.length > 80)) ||
    !['date', 'new', 'deadline'].includes(sort)
  )
    return null;
  const country = p.get('country'),
    prefecture = p.get('prefecture');
  try {
    assertGeography({ region, prefecture, format });
  } catch {
    return null;
  }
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
    region,
    format,
    tag,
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
function pageLink(url, num) {
  const p = baseQuery(url);
  if (num === 1) p.delete('page');
  else p.set('page', String(num));
  return esc(canonicalPath(url.pathname) + (p.size ? '?' + p.toString() : ''));
}
function queryFor(url, opts) {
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
const queryLink = (p) => '/events/' + (p.size ? '?' + esc(p.toString()) : '');
function listNav(opts, params) {
  const entries = [
    ['すべて', null, false],
    ['カンファレンス', 'conference', false],
    ['ハッカソン', 'hackathon', false],
    ['勉強会・LT', 'meetup', false],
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
function filterForm(opts, params) {
  const hidden = [...params]
    .filter(([k]) => !['q', 'when', 'travelSupport', 'lodgingSupport'].includes(k))
    .map(([k, v]) => '<input type="hidden" name="' + esc(k) + '" value="' + esc(v) + '">')
    .join('');
  return (
    '<form class="search-form" action="/events/" method="get"><label class="sr-only" for="query">イベント検索</label><input id="query" name="q" maxlength="80" value="' +
    esc(opts.q ?? '') +
    '" placeholder="イベント名・主催者で検索">' +
    hidden +
    '<label class="sr-only" for="when">開催期間</label><select id="when" name="when"><option value="upcoming"' +
    (opts.when === 'upcoming' ? ' selected' : '') +
    '>開催予定</option><option value="past"' +
    (opts.when === 'past' ? ' selected' : '') +
    '>過去</option><option value="all"' +
    (opts.when === 'all' ? ' selected' : '') +
    '>すべて</option></select><label class="support-option"><input type="checkbox" name="travelSupport" value="true"' +
    (opts.travelSupport ? ' checked' : '') +
    '>交通費支援あり（学生向け）</label><label class="support-option"><input type="checkbox" name="lodgingSupport" value="true"' +
    (opts.lodgingSupport ? ' checked' : '') +
    '>宿泊費支援あり（学生向け）</label><button type="submit">検索</button></form>'
  );
}
const queryNames = {
  category: '種類',
  support: '学生支援',
  when: '開催期間',
  region: '地域',
  format: '開催形式',
  tag: '技術分野',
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
function queryValue(key, val) {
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
    upcoming: '開催予定',
    past: '過去',
    all: 'すべて',
    date: '開催日順',
    new: '新着順',
    deadline: '募集期限順',
  };
  return labels[val] ?? val;
}
function activeFilters(params) {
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
function categoryIndex(env, path, rows) {
  if (path === '/events/') return rows.length > 0;
  const allow = (env.CATALOG_INDEX_CATEGORIES ?? '').split(',').map((x) => x.trim());
  return Object.hasOwn(categoryRoutes, path) && allow.includes(path) && rows.length >= 3;
}
// Category explanation shown on the unfiltered category page only (not on filtered or paginated
// URLs, so the same text is not repeated across many near-duplicate pages). Removed in d20b09e
// (2026-12-10), restored afterwards.
function editorialSection(path) {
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
const crumbsFor = (title, path) => [
  { name: SITE, path: '/' },
  ...(path !== '/events/' && path.startsWith('/events/')
    ? [{ name: '技術イベント一覧', path: '/events/' }]
    : []),
  { name: title, path },
];
function programMarkup(e) {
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
function discordCTA(invite) {
  return invite
    ? '<aside class="discord-cta"><h2>最新のイベント情報はDiscordで。</h2><p>新着イベントの共有や、参加者同士の交流はコミュニティへ。公式の参加申し込みは各イベントページで確認できます。</p><a class="cta" href="' +
        esc(invite) +
        '" rel="noopener noreferrer">Discordコミュニティに参加する</a></aside>'
    : '';
}
export async function summaryApi(request, env) {
  const c = siteConfigForRequest(env, request);
  const h = headers('application/json; charset=utf-8');
  if (!c.enabled) return Response.json({ error: 'not found' }, { status: 404, headers: h });
  try {
    return Response.json(await catalog(env.EVENTS_DB, { communityOnly: true }).summary(), {
      headers: h,
    });
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
export async function listPage(request, env, fixed = {}) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled) return errorPage(404, 'ページが見つかりません');
  const url = new URL(request.url),
    opts = listOptions(url, fixed);
  if (!opts) return errorPage(400, '検索条件が不正です');
  try {
    const events = await catalog(env.EVENTS_DB, { communityOnly: true }).list(opts),
      hasNext = events.length > PAGE_SIZE,
      rows = events.slice(0, PAGE_SIZE);
    if (opts.page > 1 && !rows.length) return errorPage(404, 'ページが見つかりません');
    const title = fixed.support
      ? '学生支援のある技術イベント'
      : fixed.category === 'hackathon'
        ? 'ハッカソン情報'
        : fixed.region === 'kansai'
          ? '大阪・関西の技術イベント'
          : fixed.category === 'conference'
            ? '技術カンファレンス'
            : fixed.category === 'meetup'
              ? '技術勉強会・LT'
              : fixed.format === 'online'
                ? 'オンライン技術イベント'
                : '共有されたイベント';
    const path = canonicalPath(url.pathname),
      query = baseQuery(url);
    for (const [k, v] of [...query]) if (v === '') query.delete(k);
    const index = c.indexable && query.size === 0 && categoryIndex(env, path, rows);
    // Curated category pages need useful independent content before indexing.
    const canonical = c.url
      ? new URL(path + (query.size ? '?' + query.toString() : ''), c.url).href
      : null;
    const intro = fixed.support
      ? '交通費・宿泊費・参加費の支援などが公式情報で確認されたイベントを掲載します。支援内容・対象・募集期限は公式募集要項を確認してください。'
      : fixed.category === 'hackathon'
        ? '開催形式、対象、応募期限、参加費を確認し、公式ページから申し込んでください。'
        : fixed.region === 'kansai'
          ? '大阪・京都・兵庫・奈良・滋賀・和歌山の現地またはハイブリッド開催を、確認済みの都道府県情報に基づいて掲載します。会場・アクセスは公式情報を確認してください。'
          : '公式情報を確認・承認した技術イベントを掲載します。日程や募集条件は変更される場合があります。';
    const params = queryFor(url, opts),
      filtered = [...params.keys()].some((k) => k !== 'when' || params.get(k) !== 'upcoming');
    const empty = filtered
      ? '<div class="empty-state"><p>この条件に合う掲載イベントはありません。</p><p>条件を変更するか、<a href="/events/">すべての掲載イベントを見る</a>。</p></div>'
      : '<div class="empty-state"><p>現在、表示できる共有イベントはありません。</p><p>開催期間を変更するか、Discordで最新の共有情報をご確認ください。</p></div>';
    const content =
      '<h1>' +
      title +
      '</h1><p class="small">Discordで共有され、公式情報を確認したイベント。</p>' +
      filterForm(opts, params) +
      (env.NATURAL_SEARCH_ENABLED === 'true'
        ? '<p><a href="/events/ai/">文章で条件を入力する（試験）</a></p>'
        : '') +
      activeFilters(params) +
      listNav(opts, params) +
      (query.size === 0 ? editorialSection(path) : '') +
      (rows.length ? rows.map(card).join('') : empty) +
      '<nav class="pagination" aria-label="ページ送り">' +
      (opts.page > 1 ? '<a href="' + pageLink(url, opts.page - 1) + '">前へ</a>' : '') +
      (hasNext ? '<a href="' + pageLink(url, opts.page + 1) + '">次へ</a>' : '') +
      '</nav>' +
      discordCTA(c.invite);
    return html(
      renderPage({
        title,
        description: intro,
        content,
        canonical,
        index,
        crumbs: crumbsFor(title, path),
        invite: c.invite,
      }),
      { index },
    );
  } catch {
    return errorPage(503, 'イベント情報を取得できません');
  }
}
export function eventSchema(e, canonical) {
  // Google's Event feature requires a real physical location and a specific event page.
  if (
    e.event_recheck_required ||
    e.public_access !== 'yes' ||
    e.format !== 'offline' ||
    !e.venue_name ||
    !e.street_address ||
    !e.address_locality ||
    !e.address_region ||
    !e.address_country ||
    !e.description ||
    !canonical ||
    e.event_status === 'postponed'
  )
    return null;
  const address = {
    '@type': 'PostalAddress',
    streetAddress: e.street_address,
    addressLocality: e.address_locality,
    addressRegion: e.address_region,
    addressCountry: e.address_country,
    ...(e.postal_code ? { postalCode: e.postal_code } : {}),
  };
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: e.name,
    startDate: e.start,
    url: canonical,
    description: e.description,
    location: { '@type': 'Place', name: e.venue_name, address },
    ...(e.end ? { endDate: e.end } : {}),
    ...(e.organizer ? { organizer: { '@type': 'Organization', name: e.organizer } } : {}),
  };
  if (e.event_status === 'cancelled') schema.eventStatus = 'https://schema.org/EventCancelled';
  else if (e.event_status === 'scheduled') schema.eventStatus = 'https://schema.org/EventScheduled';
  if (e.format === 'offline')
    schema.eventAttendanceMode = 'https://schema.org/OfflineEventAttendanceMode';
  return schema;
}
export async function detailPage(request, env, slug) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled || !validSlug(slug)) return errorPage(404, 'イベントが見つかりません');
  try {
    const db = catalog(env.EVENTS_DB, { communityOnly: true }),
      e = await db.get(slug);
    if (!e) return errorPage(404, 'イベントが見つかりません');
    const history = await db.changes(slug, e.revision);
    const historyHtml = history.length
      ? '<section><h2>公開情報の更新履歴</h2><p>承認された掲載情報の変更分類です。主催者が変更した日時とは限りません。</p><ul>' +
        history
          .map(
            (h) =>
              '<li><time datetime="' +
              esc(h.published_at) +
              '">' +
              esc(h.published_at.slice(0, 10)) +
              '</time>：' +
              esc(h.kinds.map((k) => changeLabels[k]).join('・')) +
              '</li>',
          )
          .join('') +
        '</ul></section>'
      : '';
    const canonical = c.url ? new URL(pathFor(e.slug), c.url).href : null,
      index = c.indexable && detailIndexable(e);
    const addr = [
      e.venue_name,
      e.street_address,
      e.address_locality,
      e.address_region,
      e.address_country,
      e.postal_code,
    ]
      .filter(Boolean)
      .join(' / ');
    const facts = [
      [
        '開催日時',
        localTime(e.start, e.start_at) + (e.end ? ' ～ ' + localTime(e.end, e.end_at) : ''),
      ],
      ['開催状況', value(statuses[e.event_phase ?? e.event_status])],
      ['開催形式', value(formats[e.format])],
      ['会場', value(e.location ?? (addr || null))],
      ['募集状況', value(registration[e.registration_state])],
      ['募集期限', localTime(e.deadline, e.deadline_at)],
      ['参加費', value(e.fee ?? { free: '無料', paid: '有料' }[e.fee_kind])],
      [
        '学生支援',
        value(
          e.support === 'yes' ? (e.support_details ?? 'あり') : e.support === 'no' ? 'なし' : null,
        ),
      ],
      ['主催者', value(e.organizer)],
    ];
    const content =
      '<h1>' +
      esc(e.name) +
      '</h1>' +
      tagMarkup(e) +
      (e.event_recheck_required || e.stale
        ? '<p class="warning">最新の日程・募集条件は公式情報を再確認してください。</p>'
        : '') +
      (e.description ? '<p class="lead">' + esc(e.description) + '</p>' : '') +
      '<dl>' +
      facts.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') +
      '</dl>' +
      programMarkup(e) +
      (e.support_url
        ? '<p><a href="' +
          esc(e.support_url) +
          '" rel="noopener noreferrer">公式の学生支援情報</a></p>'
        : '') +
      '<p class="small">公式確認：' +
      esc(e.source_checked_at?.slice(0, 10) ?? '未確認') +
      ' · イベント共有鯖は主催者ではありません。</p><p><a class="cta" href="' +
      esc(e.url) +
      '" rel="noopener noreferrer">公式サイトで詳細を確認</a></p>' +
      (historyHtml
        ? '<details><summary>掲載情報の更新履歴</summary>' + historyHtml + '</details>'
        : '');

    return html(
      renderPage({
        title: e.name,
        description: e.description ?? e.name + 'の開催情報と公式リンク。',
        content,
        canonical,
        index,
        schema: eventSchema(e, canonical),
        crumbs: crumbsFor(e.name, pathFor(e.slug)),
        invite: c.invite,
      }),
      { index },
    );
  } catch {
    return errorPage(503, 'イベント情報を取得できません');
  }
}
export async function listApi(request, env) {
  const c = siteConfigForRequest(env, request),
    h = headers('application/json; charset=utf-8');
  if (!c.enabled) return Response.json({ error: 'not found' }, { status: 404, headers: h });
  const opts = listOptions(new URL(request.url));
  if (!opts) return Response.json({ error: 'invalid query' }, { status: 400, headers: h });
  try {
    const rows = await catalog(env.EVENTS_DB, { communityOnly: true }).list(opts);
    return Response.json(
      { events: rows.slice(0, PAGE_SIZE), page: opts.page, hasNext: rows.length > PAGE_SIZE },
      { headers: h },
    );
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
export async function detailApi(request, env, slug) {
  const c = siteConfigForRequest(env, request),
    h = headers('application/json; charset=utf-8');
  if (!c.enabled || !validSlug(slug))
    return Response.json({ error: 'not found' }, { status: 404, headers: h });
  try {
    const db = catalog(env.EVENTS_DB, { communityOnly: true }),
      e = await db.get(slug);
    return e
      ? Response.json({ ...e, changes: await db.changes(slug, e.revision) }, { headers: h })
      : Response.json({ error: 'not found' }, { status: 404, headers: h });
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: h });
  }
}
export async function sitemapResponse(request, env, next) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled) return next();
  const h = headers('application/xml; charset=utf-8', c.indexable);
  if (!c.indexable)
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
      { headers: h },
    );
  try {
    const db = catalog(env.EVENTS_DB, { communityOnly: true }),
      rows = await db.sitemapRows(),
      upcoming = await db.list({ limit: 1 });
    const routes = [...staticRoutes, ...(upcoming.length ? ['/events/'] : [])];
    for (const [path, fixed] of Object.entries(categoryRoutes)) {
      if (
        !(env.CATALOG_INDEX_CATEGORIES ?? '')
          .split(',')
          .map((x) => x.trim())
          .includes(path)
      )
        continue;
      const candidates = await db.list({ ...fixed, limit: 3 });
      if (categoryIndex(env, path, candidates)) routes.push(path);
    }
    const xml = routes
      .map((path) => '<url><loc>' + esc(new URL(path, c.url).href) + '</loc></url>')
      .concat(
        rows.map(
          (row) =>
            '<url><loc>' +
            esc(new URL(pathFor(row.slug), c.url).href) +
            '</loc><lastmod>' +
            esc(row.published_at) +
            '</lastmod></url>',
        ),
      )
      .join('');
    return new Response(
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        xml +
        '</urlset>',
      { headers: h },
    );
  } catch {
    return new Response('Sitemap unavailable', {
      status: 503,
      headers: headers('text/plain; charset=utf-8'),
    });
  }
}

const llmOn = (env) =>
  env.LLM_INTENT_ENABLED === 'true' &&
  typeof env.AI?.run === 'function' &&
  typeof env.LLM_RATE_LIMIT?.limit === 'function';
export async function naturalSearchPage(request, env) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled || env.NATURAL_SEARCH_ENABLED !== 'true')
    return errorPage(404, 'ページが見つかりません');
  const title = '自然言語で技術イベントを探す（試験）';
  let formText = '',
    analysis = '';
  if (request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin !== new URL(request.url).origin) return errorPage(403, '検索元が不正です');
    if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
      return errorPage(415, '入力形式が不正です');
    const reader = request.body?.getReader();
    if (!reader) return errorPage(400, '入力がありません');
    let total = 0,
      body = '';
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 4096) {
          void reader.cancel().catch(() => {});
          return errorPage(413, '入力が長すぎます');
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    const params = new URLSearchParams(body);
    if (params.getAll('query').length !== 1 || [...params.keys()].some((k) => k !== 'query'))
      return errorPage(400, '入力が不正です');
    formText = params.get('query');
    if (formText.length > 240) return errorPage(413, '入力が長すぎます');
    const intent = await interpretWithLlm(formText, env);
    analysis =
      '<section aria-live="polite"><h2>検索条件の解釈</h2>' +
      (intent.status === 'ready'
        ? '<p>条件を確認してから検索してください。' +
          (intent.source === 'llm'
            ? '条件はルールが抽出しました。残った語句「' +
              esc(intent.judged ?? '') +
              '」は、AI（Cloudflare Workers AI）が検索条件ではない言い回しと判定しました。間違いがないか確認してください。'
            : '元の入力は外部AIへ送信しません。') +
          '</p><dl>' +
          Object.entries(intent.args)
            .map(
              ([k, v]) =>
                '<dt>' +
                esc(queryNames[k] ?? k) +
                '</dt><dd>' +
                esc(queryValue(k, String(v))) +
                '</dd>',
            )
            .join('') +
          '</dl><p>対象国：日本と確認済みの公開イベント</p><p><a href="#query">入力を書き直す</a> ／ <a class="cta" href="/events/?' +
          esc(intentQuery(intent.args)) +
          '">この条件で検索する</a></p>'
        : '<p>条件を完全に解釈できませんでした。条件を勝手に緩和しません。</p><ul>' +
          intent.reasons.map((x) => '<li>' + esc(x) + '</li>').join('') +
          '</ul><p>地域・技術・開催日などを短く書き直してください。参加資格や募集状況は公式情報も確認してください。</p><p><a href="#query">入力を書き直す</a> ／ <a href="/events/">通常検索を開く</a></p>') +
      '</section>';
  }
  const content =
    '<h1>' +
    title +
    '</h1><p>対応する条件をルールで抽出します。' +
    (llmOn(env)
      ? 'ルールで解釈しきれず短い語句が残った場合に限り、その語句だけ（入力全体ではありません）を、言い回しか検索条件かの判定のためにCloudflare Workers AIへ送信することがあります。条件はAIではなくルールが抽出し、検索前に必ず確認します。'
      : 'LLMは使用しません。') +
    '未対応の条件があるときは通常検索・公式情報で確認してください。</p><form method="post" action="/events/ai/"><label for="query">探したいイベント</label><textarea id="query" name="query" rows="3" maxlength="240" required>' +
    esc(formText) +
    '</textarea><button type="submit">条件を確認する</button></form><p>例：来週大阪でGoの勉強会 ／ 学生支援と交通費支援のあるカンファレンス</p>' +
    analysis +
    '<p><a href="/events/">通常検索へ戻る</a></p>';
  return html(
    renderPage({
      title,
      description: '日本語の検索条件を確認する試験機能',
      content,
      index: false,
      invite: c.invite,
    }),
    { index: false },
  );
}

export async function scholarshipReportPage(request, env) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled || env.SCHOLARSHIP_REPORT_ENABLED !== 'true')
    return errorPage(404, 'ページが見つかりません');
  if (new URL(request.url).search) return errorPage(400, '検索条件が不正です');
  try {
    const r = await catalog(env.EVENTS_DB, { communityOnly: true }).scholarshipReport();
    const items = [
      ['掲載イベント総数', r.events],
      ['学生支援あり', r.support_events],
      ['支援なし（確認済み）', r.no_support_events],
      ['学生支援未確認', r.unknown_events],
      ['支援あり・個別制度未登録', r.aggregate_only_events],
      ['登録済み個別制度数', r.programs],
      ['交通費支援あり', r.travel],
      ['宿泊費支援あり', r.lodging],
      ['参加費支援あり', r.ticket],
      ['専門学生が支援対象', r.vocational],
      ['同一制度で交通費支援あり・専門学生対象', r.travel_vocational],
      ['応募期限前の制度（受付中とは限らない）', r.future_deadline],
    ];
    const title = '技術イベント学生支援の掲載データ集計';
    const content =
      '<h1>' +
      title +
      '</h1><p>集計時点：<time datetime="' +
      esc(r.as_of) +
      '">' +
      esc(r.as_of) +
      '</time></p><p>対象：日本開催と確認済みの承認済み掲載イベントのうち、終了時刻が過ぎておらず、中止・延期・終了扱いではないもの。国内全体の統計ではありません。制度数とイベント数は別の母数で、支援種別は重複します。未確認は支援なしを意味しません。</p>' +
      (r.events === 0 ? '<p>現在、集計対象の掲載データはありません。</p>' : '') +
      '<table><caption>公開カタログの集計（件）</caption><tbody>' +
      items
        .map(([k, v]) => '<tr><th scope="row">' + esc(k) + '</th><td>' + esc(v) + '</td></tr>')
        .join('') +
      '</tbody></table><p><a href="/scholarships/">掲載済み学生支援を探す</a> ／ <a href="/guides/student-support/">支援制度の確認方法</a></p>' +
      discordCTA(c.invite);
    return html(
      renderPage({
        title,
        description: '確認済み公開カタログにおける学生支援の集計。国内全体を網羅しません。',
        content,
        index: false,
        invite: c.invite,
      }),
      { index: false },
    );
  } catch {
    return errorPage(503, '集計を取得できません');
  }
}
