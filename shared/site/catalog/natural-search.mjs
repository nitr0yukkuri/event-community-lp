import { siteConfigForRequest } from '../runtime-config.mjs';
import { errorPage, html } from './http.mjs';
import { interpretWithLlm } from '../../search/llm-intent.mjs';
import { escapeHtml as esc, renderPage } from '../html.mjs';
import { queryNames, queryValue } from './markup.mjs';
import { intentQuery } from '../../search/intent.mjs';

const llmOn = (env) =>
  env.LLM_INTENT_ENABLED === 'true' &&
  typeof env.AI?.run === 'function' &&
  typeof env.LLM_RATE_LIMIT?.limit === 'function';
// Same-origin POST never exposes the raw sentence in the URL. Runtime flag controls this UI.
export function naturalSearchEntry(env) {
  if (env.NATURAL_SEARCH_ENABLED !== 'true') return '';
  return (
    '<section class="natural-entry" aria-labelledby="natural-entry-title"><h2 id="natural-entry-title">文章でイベントを探す</h2><p>' +
    (llmOn(env)
      ? '検索条件の解釈を補助するAI判定があります。'
      : 'ルールで検索条件を抽出します。AIは使いません。') +
    '検索前に条件をご確認ください。</p><form method="post" action="/events/ai/"><label for="natural-query">探したいイベント</label><textarea id="natural-query" name="query" rows="2" maxlength="240" placeholder="例：関西でインフラの勉強会" required></textarea><button type="submit">条件を確認する</button></form></section>'
  );
}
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
      currentPath: '/events/ai/',
    }),
    { index: false },
  );
}
