import { siteConfigForRequest } from '../runtime-config.mjs';
import { errorPage, html } from './http.mjs';
import {
  interpretForNaturalSearch,
  completionOn,
  legacyJudgeOn,
} from '../../search/intent-completion.mjs';
import { escapeHtml as esc, renderPage } from '../html.mjs';
import { queryNames, queryValue } from './markup.mjs';
import { intentQuery } from '../../search/intent.mjs';

const llmOn = legacyJudgeOn;
const completionOptIn = (env, checked = false) =>
  completionOn(env)
    ? '<label class="completion-opt-in"><input type="checkbox" name="aiCompletion" value="1"' +
      (checked ? ' checked' : '') +
      '><span><strong>AI補完も利用する</strong><small>未解釈の語句と必要最小限の条件（すべて未解釈なら入力全文）をCloudflare Workers AIへ送信します。個人情報は入力しないでください。</small></span></label>'
    : '';
const conditionsMarkup = (args) =>
  '<dl class="condition-list">' +
  Object.entries(args)
    .map(
      ([k, v]) =>
        '<dt>' + esc(queryNames[k] ?? k) + '</dt><dd>' + esc(queryValue(k, String(v))) + '</dd>',
    )
    .join('') +
  '</dl>';

function completionPreview(intent) {
  const c = intent.completion;
  if (!c) return '';
  const literal = intent.source === 'keyword';
  return (
    '<section class="completion-preview" aria-label="' +
    (literal ? 'キーワード候補' : 'AI補完候補') +
    '"><h3>' +
    (literal ? 'キーワード検索候補（未確定）' : 'AIの補完候補（未確定）') +
    '</h3>' +
    (literal
      ? '<p>技術名を原文から確認しました。AIには送信していません。</p>'
      : '<p>AIは検索条件の候補だけを提案しました。元の条件を置き換えず、イベント情報は生成しません。</p>') +
    (Object.hasOwn(c.args, 'q')
      ? '<p>検索語はイベント名・主催者・説明文の文字列の一部に一致する情報を探します。技術タグや内容の確約ではありません。</p>'
      : '') +
    (c.proposals.length
      ? '<ul>' +
        c.proposals
          .map(
            (p) =>
              '<li>「' +
              esc(p.evidence) +
              '」から <strong>' +
              esc(queryNames[p.field] ?? p.field) +
              '：' +
              esc(queryValue(p.field, p.value)) +
              '</strong> を提案</li>',
          )
          .join('') +
        '</ul>'
      : '<p>確実な候補はありません。</p>') +
    (c.rejectedEvidence.length
      ? '<p class="warning">意味の対応を確認できなかった語句：「' +
        esc(c.rejectedEvidence.join('」、 「')) +
        '」。このAI提案は検索条件に採用しません。</p>'
      : '') +
    (c.unresolved
      ? '<p class="warning">未解釈の条件：「' +
        esc(c.unresolved) +
        '」。この条件を勝手に外して検索しません。</p>'
      : '') +
    (c.message ? '<p>' + esc(c.message) + '</p>' : '') +
    (c.canConfirm
      ? '<p>以下は検索に使う全条件です。候補が元の意味より広い場合があります。細かい希望は公式ページで確認してください。</p>' +
        conditionsMarkup(c.args) +
        '<p>対象国：日本と確認済みの公開イベント</p><p><a class="cta" href="/events/?' +
        esc(intentQuery(c.args)) +
        '">' +
        (literal ? '検索語を採用して検索する' : 'AI候補を採用して検索する') +
        '</a> ／ <a href="#query">入力を書き直す</a></p>'
      : '') +
    '</section>'
  );
}
// Same-origin POST never exposes the raw sentence in the URL. Runtime flag controls this UI.
export function naturalSearchEntry(env) {
  if (env.NATURAL_SEARCH_ENABLED !== 'true') return '';
  return (
    '<section class="natural-entry catalog-entry" aria-labelledby="natural-entry-title"><div class="search-heading"><h2 id="natural-entry-title">文章で探す</h2></div><p class="search-hint">' +
    (completionOn(env)
      ? 'AI補完は任意です。'
      : llmOn(env)
        ? 'AIが条件の解釈を補助します。'
        : 'AI未使用。') +
    '条件を確認して検索します。</p><form class="natural-form" method="post" action="/events/ai/"><label class="sr-only" for="natural-query">探したいイベント</label><textarea id="natural-query" name="query" rows="1" maxlength="240" placeholder="例：関西でGo" required></textarea>' +
    completionOptIn(env) +
    '<div class="natural-actions"><button type="submit">条件を確認する <span aria-hidden="true">→</span></button></div></form>' +
    '<form class="natural-presets" method="post" action="/events/ai/" aria-label="自然言語検索の例"><span>例</span>' +
    [
      ['関西でインフラの勉強会', '関西インフラ'],
      ['オンラインのハッカソン', 'オンラインハック'],
      ['交通費支援のあるカンファレンス', '交通費支援'],
    ]
      .map(
        ([query, label]) =>
          '<button type="submit" name="query" value="' +
          esc(query) +
          '" title="' +
          esc(query) +
          '" aria-label="' +
          esc(label + '：' + query) +
          '">' +
          esc(label) +
          '</button>',
      )
      .join('') +
    '</form></section>'
  );
}
export async function naturalSearchPage(request, env) {
  const c = siteConfigForRequest(env, request);
  if (!c.enabled || env.NATURAL_SEARCH_ENABLED !== 'true')
    return errorPage(404, 'ページが見つかりません');
  const title = '自然言語で技術イベントを探す（試験）';
  let formText = '',
    analysis = '',
    consent = false;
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
    if (
      params.getAll('query').length !== 1 ||
      params.getAll('aiCompletion').length > 1 ||
      (params.has('aiCompletion') && params.get('aiCompletion') !== '1') ||
      [...params.keys()].some((k) => !['query', 'aiCompletion'].includes(k))
    )
      return errorPage(400, '入力が不正です');
    consent = params.get('aiCompletion') === '1';
    formText = params.get('query');
    if (formText.length > 240) return errorPage(413, '入力が長すぎます');
    const intent = await interpretForNaturalSearch(formText, env, { consent });
    analysis =
      '<section class="search-review" aria-live="polite"><p class="eyebrow">REVIEW</p><h2>検索条件の解釈</h2>' +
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
        : (intent.source === 'keyword'
            ? '<p>技術名を検索語として確認しました。検索前に条件を確認してください。</p>'
            : '<p>条件を完全に解釈できませんでした。条件を勝手に緩和しません。</p><ul>' +
              intent.reasons.map((x) => '<li>' + esc(x) + '</li>').join('') +
              '</ul>') +
          (Object.keys(intent.args).length
            ? '<h3>ルールで確認できた条件</h3>' + conditionsMarkup(intent.args)
            : '') +
          (intent.completionQuestion ? '<p>' + esc(intent.completionQuestion) + '</p>' : '') +
          (intent.completionState
            ? '<p>現在AI補完を利用できません。条件を書き直すか通常検索を利用してください。</p>'
            : '') +
          completionPreview(intent) +
          (intent.source === 'keyword'
            ? ''
            : '<p>地域・技術・開催日などを短く書き直してください。参加資格や募集状況は公式情報も確認してください。</p>') +
          '<p><a href="#query">入力を書き直す</a> ／ <a href="/events/">通常検索を開く</a></p>') +
      '</section>';
  }
  const content =
    '<div class="catalog-heading"><p class="eyebrow">NATURAL SEARCH</p><h1>' +
    title +
    '</h1></div><section class="natural-entry review-entry"><p class="search-hint">対応する条件をルールで抽出します。' +
    (completionOn(env)
      ? 'AI補完を選択した場合だけ、ルールで解釈できなかった短い語句と必要最小限の検索条件をCloudflare Workers AIへ送信します。全て未解釈の場合は短い入力全体が対象になります。候補と根拠を確認し、自分で条件を採用してください。不明な条件は残します。'
      : llmOn(env)
        ? 'ルールで解釈しきれず短い語句が残った場合に限り、その語句だけ（入力全体ではありません）を、言い回しか検索条件かの判定のためにCloudflare Workers AIへ送信することがあります。条件はAIではなくルールが抽出し、検索前に必ず確認します。'
        : 'LLMは使用しません。') +
    '未対応の条件があるときは通常検索・公式情報で確認してください。</p><form class="natural-form" method="post" action="/events/ai/"><label for="query">探したいイベント</label><textarea id="query" name="query" rows="3" maxlength="240" required>' +
    esc(formText) +
    '</textarea>' +
    completionOptIn(env, consent) +
    '<div class="natural-actions"><button type="submit">条件を確認する <span aria-hidden="true">→</span></button></div></form><p class="small search-examples">例：来週大阪でGoの勉強会 ／ 学生支援と交通費支援のあるカンファレンス</p></section>' +
    analysis +
    '<p><a href="/events/">通常検索へ戻る</a></p>';
  return html(
    renderPage({
      title,
      description: '日本語の検索条件を確認する試験機能',
      content,
      index: false,
      invite: c.invite,
      currentPath: '/events/ai/',
    }),
    { index: false },
  );
}
