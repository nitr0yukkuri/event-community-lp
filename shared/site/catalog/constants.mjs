import { SITE_NAME } from '../seo.mjs';
import { categoryLabels } from '../../catalog/domain.mjs';
import { escapeHtml as esc } from '../html.mjs';

export const SITE = SITE_NAME;
export const PAGE_SIZE = 30;
// API-only compact view of the same stable 30-item page; Web keeps PAGE_SIZE.
export const MEMBER_PAGE_SIZE = 5;
export const MEMBER_WINDOWS = PAGE_SIZE / MEMBER_PAGE_SIZE;
export const MAX_PAGE = 1000;
export const CATEGORIES = Object.keys(categoryLabels);
export const statuses = {
  scheduled: '開催予定',
  postponed: '延期',
  cancelled: '中止',
  completed: '開催終了',
  ongoing: '開催中',
  started_unknown: '開始時刻経過（終了未確認）',
};
export const registration = {
  open: '募集あり（公式情報確認時点）',
  closed: '募集終了・受付対象外',
  unknown: '未確認',
};
export const formats = { online: 'オンライン', offline: '現地開催', hybrid: 'ハイブリッド' };
export const pathFor = (slug) => '/events/' + slug + '/';
export const localTime = (original, utc) =>
  original && utc
    ? '<time datetime="' + esc(utc) + '">' + esc(original.replace('T', ' ')) + '</time>'
    : '未確認';
export const value = (x) => (x ? esc(x) : '未確認');
export const detailIndexable = (e) => Boolean(e.description);
const tracking = (k) => /^utm_/i.test(k) || ['gclid', 'fbclid'].includes(k.toLowerCase());
export const canonicalPath = (p) => (p.endsWith('/') ? p : p + '/');
export const baseQuery = (url) =>
  new URLSearchParams(
    [...url.searchParams].filter(([k]) => !tracking(k)).sort(([a], [b]) => a.localeCompare(b)),
  );
