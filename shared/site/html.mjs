import { breadcrumbSchema } from './editorial.mjs';
import { SITE_NAME } from './seo.mjs';

export const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const jsonLd = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

const mobileNavIcons = {
  home: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="m3 10 9-7 9 7"></path>
    <path d="M5 9v11h14V9M9 20v-6h6v6"></path>
  </svg>`,
  events: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="3" y="5" width="18" height="16" rx="2"></rect>
    <path d="M16 3v4M8 3v4M3 10h18"></path>
    <path d="m9 15 2 2 4-4"></path>
  </svg>`,
  guides: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 7v14M12 7C10 5 7 4 3 5v14c4-1 7 0 9 2m0-14c2-2 5-3 9-2v14c-4-1-7 0-9 2"></path>
  </svg>`,
  discord: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"></path>
    <path d="M8 12h.01M12 12h.01M16 12h.01"></path>
  </svg>`,
};

export function mobileNav({
  invite = null,
  guidesEnabled = false,
  active = 'home',
  eventsHref = '/events/',
} = {}) {
  const links = [
    ['home', '/', 'ホーム'],
    ['events', eventsHref, 'イベント'],
    ...(guidesEnabled ? [['guides', '/guides/', 'ガイド']] : []),
    ...(invite ? [['discord', invite, 'Discord']] : []),
  ];
  return (
    '<nav class="mobile-bottom-nav" aria-label="スマートフォン用ナビゲーション">' +
    links
      .map(([key, href, label]) => {
        const current = active === key;
        return (
          '<a class="mobile-bottom-nav__link' +
          (current ? ' is-active' : '') +
          '" href="' +
          escapeHtml(href) +
          '"' +
          (current ? ' aria-current="page"' : '') +
          (key === 'discord' ? ' rel="noopener noreferrer"' : '') +
          '>' +
          mobileNavIcons[key] +
          '<span>' +
          label +
          '</span></a>'
        );
      })
      .join('') +
    '</nav>'
  );
}

export function renderPage({
  title,
  description,
  content,
  canonical,
  index = false,
  schema = null,
  crumbs = null,
  invite = null,
  eventHref = '/events/',
  eventsHref = eventHref,
  guidesEnabled = false,
  active = 'events',
}) {
  const breadcrumb = crumbs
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
    '"><link rel="icon" href="/icons/tech-community-192.png" type="image/png" sizes="192x192"><link rel="apple-touch-icon" href="/icons/tech-community-192.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#f7f7f5"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="default"><script src="/pwa-register.js" defer></script><link rel="stylesheet" href="/catalog.css"><link rel="stylesheet" href="/mobile-nav.css">' +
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
    (invite
      ? '<a class="cta" href="' +
        escapeHtml(invite) +
        '" rel="noopener noreferrer">Discordコミュニティに参加する</a>'
      : '') +
    '<p>イベント共有鯖は、各イベントの主催者ではありません。</p></footer>' +
    mobileNav({ invite, guidesEnabled, active, eventsHref }) +
    '</body></html>'
  );
}
