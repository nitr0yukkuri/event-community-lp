import { siteConfigForRequest } from '../runtime-config.mjs';
import { errorPage, html } from './http.mjs';
import { catalog } from '../../catalog/repository.mjs';
import { escapeHtml as esc, renderPage } from '../html.mjs';
import { discordCTA } from './markup.mjs';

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
        currentPath: '/scholarships/report/',
        guidesEnabled: c.guidesIndexable,
      }),
      { index: false },
    );
  } catch {
    return errorPage(503, '集計を取得できません');
  }
}
