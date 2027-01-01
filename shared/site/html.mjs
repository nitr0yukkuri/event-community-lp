import { breadcrumbSchema } from './editorial.mjs';
import { renderMobileTabBar } from './mobile-tabs.mjs';
import { SITE_NAME } from './seo.mjs';

export const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const jsonLd = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

export function renderPage({
  title,
  description,
  content,
  canonical,
  index = false,
  schema = null,
  crumbs = null,
  showBreadcrumbs = true,
  compactFooter = false,
  invite = null,
  eventHref = '/events/',
  currentPath = '/events/',
}) {
  const breadcrumb =
    crumbs && showBreadcrumbs
      ? '<nav aria-label="パンくずリスト" class="breadcrumbs">' +
        crumbs
          .map((c, i) =>
            i === crumbs.length - 1
              ? '<span aria-current="page">' + escapeHtml(c.name) + '</span>'
              : '<a href="' + escapeHtml(c.path) + '">' + escapeHtml(c.name) + '</a>',
          )
          .join('') +
        '</nav>'
      : '';
  const image = canonical ? escapeHtml(new URL('/ogp.png', canonical).href) : null;
  const social = image
    ? '<meta property="og:image" content="' +
      image +
      '"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="イベント共有鯖は、学生エンジニア向けに技術イベント情報を共有するDiscordコミュニティです。"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="' +
      image +
      '">'
    : '';
  return (
    '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escapeHtml(title + ' | ' + SITE_NAME) +
    '</title><meta name="description" content="' +
    escapeHtml(description) +
    '"><meta name="robots" content="' +
    (index ? 'index, follow, max-image-preview:large' : 'noindex, follow') +
    '"><link rel="icon" href="/icons/tech-community-192.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/icons/tech-community-192.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#fafafa"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><script src="/pwa-register.js" defer></script><link rel="stylesheet" href="/catalog.css"><link rel="stylesheet" href="/mobile-tabs.css">' +
    (canonical
      ? '<link rel="canonical" href="' +
        escapeHtml(canonical) +
        '"><meta property="og:url" content="' +
        escapeHtml(canonical) +
        '">'
      : '') +
    '<meta property="og:title" content="' +
    escapeHtml(title + ' | ' + SITE_NAME) +
    '"><meta property="og:description" content="' +
    escapeHtml(description) +
    '"><meta property="og:type" content="website"><meta property="og:site_name" content="' +
    SITE_NAME +
    '"><meta property="og:locale" content="ja_JP">' +
    social +
    (index && crumbs && canonical
      ? '<script type="application/ld+json">' +
        jsonLd(breadcrumbSchema(canonical, crumbs)) +
        '</script>'
      : '') +
    (schema && index ? '<script type="application/ld+json">' + jsonLd(schema) + '</script>' : '') +
    '</head><body><header><a href="/">' +
    SITE_NAME +
    '</a><nav aria-label="メインナビゲーション"><a href="' +
    escapeHtml(eventHref) +
    '">イベント情報</a>' +
    (invite
      ? '<a class="nav-join" href="' +
        escapeHtml(invite) +
        '" rel="noopener noreferrer">Discordに参加</a>'
      : '') +
    '</nav></header><main>' +
    breadcrumb +
    content +
    '</main><footer><a href="/about/">情報の確認・訂正について</a>' +
    (invite && !compactFooter
      ? '<a class="cta" href="' +
        escapeHtml(invite) +
        '" rel="noopener noreferrer">Discordコミュニティに参加する</a>'
      : '') +
    '<p>イベント共有鯖は、各イベントの主催者ではありません。</p></footer>' +
    renderMobileTabBar(currentPath, eventHref, invite) +
    '</body></html>'
  );
}
