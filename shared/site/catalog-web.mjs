import { officialNavigationUrl } from './catalog/official-navigation.mjs';
import { naturalSearchEntry, naturalSearchExamples } from './catalog/natural-search.mjs';
import { siteConfigForRequest } from './runtime-config.mjs';
import { errorPage, html } from './catalog/http.mjs';
import { listOptions, conflictingListForm, queryFor, pageLink } from './catalog/query.mjs';
import { catalog } from '../catalog/repository.mjs';
import {
  PAGE_SIZE,
  canonicalPath,
  baseQuery,
  pathFor,
  detailIndexable,
  localTime,
  value,
  statuses,
  formats,
  registration,
} from './catalog/constants.mjs';
import {
  categoryIndex,
  filterForm,
  geographyFormNotice,
  activeFilters,
  listNav,
  keywordSearch,
  approachingDeadline,
  editorialSection,
  card,
  crumbsFor,
  tagMarkup,
  programMarkup,
} from './catalog/markup.mjs';
import { renderPage, escapeHtml as esc } from './html.mjs';
import { validSlug } from '../catalog/domain.mjs';
import { changeLabels } from '../catalog/changes.mjs';
export { summaryApi, listApi, detailApi } from './catalog/api.mjs';
export { sitemapResponse } from './catalog/sitemap.mjs';
export { naturalSearchPage } from './catalog/natural-search.mjs';
export { scholarshipReportPage } from './catalog/scholarship-report.mjs';

export async function listPage(request, env, fixed = {}) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled) return errorPage(404, 'ページが見つかりません');
  const url = new URL(request.url),
    opts = listOptions(url, fixed);
  if (!opts) {
    const conflict = conflictingListForm(url, fixed);
    if (!conflict) return errorPage(400, '検索条件が不正です');
    const { opts: submitted, conflicts } = conflict;
    const params = queryFor(url, submitted);
    const title = '検索条件の修正';
    return html(
      renderPage({
        title,
        description: '検索条件の組み合わせを修正してください。',
        content:
          '<h1>' +
          title +
          '</h1>' +
          geographyFormNotice(conflicts) +
          activeFilters(params) +
          filterForm(submitted, params, { expanded: true }),
        index: false,
        invite: c.invite,
        currentPath: '/events/',
      }),
      { status: 400, index: false },
    );
  }
  try {
    const now = Date.now();
    const events = await catalog(env.EVENTS_DB, { communityOnly: true }).list({ ...opts, now }),
      hasNext = events.length > PAGE_SIZE,
      rows = events.slice(0, PAGE_SIZE);
    const urgentCount = rows.filter((e) => approachingDeadline(e, now) !== null).length;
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
      filtered = [...params.keys()].some(
        (k) => k !== 'sort' && (k !== 'when' || params.get(k) !== 'upcoming'),
      );
    const empty = filtered
      ? '<div class="empty-state"><p>この条件に合う掲載イベントはありません。</p><p>条件を変更するか、<a href="/events/">すべての掲載イベントを見る</a>。</p></div>'
      : '<div class="empty-state"><p>現在、表示できる共有イベントはありません。</p><p>開催期間を変更するか、Discordで最新の共有情報をご確認ください。</p></div>';
    const naturalOn = env.NATURAL_SEARCH_ENABLED === 'true';
    const advancedCount = [...params].filter(
      ([k, v]) =>
        k !== 'category' &&
        !(k === 'support' && v === 'yes') &&
        !(k === 'when' && v === 'upcoming') &&
        !(k === 'sort' && v === 'date'),
    ).length;
    const editorial = query.size === 0 ? editorialSection(path) : '';
    const content =
      '<div class="catalog-list-view"><div class="catalog-heading"><h1>' +
      (path === '/events/' ? 'イベントを探す' : title) +
      '</h1><p class="catalog-stats">このページに' +
      rows.length +
      '件' +
      (urgentCount ? ' · 締切7日以内 ' + urgentCount + '件' : '') +
      '</p></div><section id="event-search-controls" class="catalog-search" aria-label="イベント検索">' +
      (naturalOn ? naturalSearchEntry(env) : keywordSearch(opts, params)) +
      '</section><div class="catalog-tools">' +
      listNav(opts, params) +
      '<details class="catalog-filter-disclosure"><summary>絞り込み' +
      (advancedCount ? ' (' + advancedCount + ')' : '') +
      '</summary><div class="catalog-filter-panel">' +
      activeFilters(params) +
      filterForm(opts, params, { inline: true, showQuery: naturalOn }) +
      naturalSearchExamples(env) +
      '</div></details></div><section class="catalog-results" aria-labelledby="results-title"><h2 id="results-title" class="sr-only">' +
      (filtered ? '検索結果' : '公開イベント') +
      '</h2>' +
      (rows.length
        ? '<div class="event-list">' + rows.map((e) => card(e, now)).join('') + '</div>'
        : empty) +
      '<nav class="pagination" aria-label="ページ送り">' +
      (opts.page > 1 ? '<a href="' + pageLink(url, opts.page - 1) + '">前へ</a>' : '') +
      (hasNext ? '<a href="' + pageLink(url, opts.page + 1) + '">次へ</a>' : '') +
      '</nav></section><p class="catalog-source-note">公式情報の確認時点で掲載。受付・日程は公式ページでご確認ください。</p>' +
      (editorial
        ? '<details class="catalog-about"><summary>イベントの探し方・掲載方針</summary>' +
          editorial +
          '</details>'
        : '') +
      '</div>';
    return html(
      renderPage({
        title,
        description: intro,
        content,
        canonical,
        index,
        crumbs: crumbsFor(title, path),
        showBreadcrumbs: false,
        compactFooter: true,
        invite: c.invite,
        currentPath: path,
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
      esc(officialNavigationUrl(e.url, env.OFFICIAL_NAVIGATION_UTM_URLS)) +
      '" data-analytics-event="official-event" rel="noopener noreferrer">公式サイトで詳細を確認</a></p>' +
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
        currentPath: pathFor(e.slug),
      }),
      { index },
    );
  } catch {
    return errorPage(503, 'イベント情報を取得できません');
  }
}
