import { renderPage, escapeHtml as esc } from '../html.mjs';

export function headers(type = 'text/html; charset=utf-8', index = false) {
  return {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; worker-src 'self'; manifest-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    ...(!index ? { 'X-Robots-Tag': 'noindex, follow' } : {}),
  };
}
export function html(body, { status = 200, index = false } = {}) {
  return new Response(body, { status, headers: headers(undefined, index) });
}
export function errorPage(status, message) {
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
