import { EDITORIAL_NOTE } from '../catalog/editorial-attribution.mjs';
import { catalog } from '../catalog/repository.mjs';
import { siteConfigForRequest } from './runtime-config.mjs';
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
  );
const text = (s) =>
  String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
const stamp = (s) =>
  new Date(s)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
const encoder = new TextEncoder();
const warning = (e) =>
  [
    e.event_recheck_required ? 'イベントの公式情報に再確認が必要です。' : null,
    e.scholarship_recheck_required ? '学生支援の公式情報に再確認が必要です。' : null,
  ]
    .filter(Boolean)
    .join(' ');
export function fold(line) {
  let result = '',
    part = '',
    bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += part + '\r\n';
      part = ' ';
      bytes = 1;
    }
    part += char;
    bytes += size;
  }
  return result + part;
}
export function calendar(events, origin) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Event Share//Public Catalog//JA',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:イベント共有鯖',
  ];
  const host = new URL(origin).host;
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + e.slug + '@' + host,
      'DTSTAMP:' + stamp(e.published_at),
      'DTSTART:' + stamp(e.start_at),
    );
    if (e.end_at) lines.push('DTEND:' + stamp(e.end_at));
    if (e.revision) lines.push('SEQUENCE:' + e.revision);
    lines.push(
      'SUMMARY:' + text(e.name),
      'DESCRIPTION:' +
        text(
          [
            warning(e),
            e.description,
            '出典: ' + e.url,
            EDITORIAL_NOTE,
            '公式確認日: ' + (e.source_checked_at ?? '未確認'),
          ]
            .filter(Boolean)
            .join('\n'),
        ),
      'URL:' + e.url,
    );
    if (e.location) lines.push('LOCATION:' + text(e.location));
    lines.push(
      'STATUS:' +
        (e.event_status === 'cancelled'
          ? 'CANCELLED'
          : e.event_status === 'postponed' || e.event_recheck_required
            ? 'TENTATIVE'
            : 'CONFIRMED'),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
export function rss(events, origin) {
  const root = new URL('/events/', origin).href;
  const items = events
    .map((e) => {
      const link = new URL('/events/' + e.slug + '/', origin).href;
      return (
        '<item><title>' +
        esc(e.name) +
        '</title><link>' +
        esc(link) +
        '</link><guid isPermaLink="true">' +
        esc(link) +
        '</guid><description>' +
        esc(
          [
            warning(e),
            e.description,
            '開催: ' + e.start,
            '出典: ' + e.url,
            '公式確認日: ' + (e.source_checked_at ?? '未確認'),
            EDITORIAL_NOTE,
          ]
            .filter(Boolean)
            .join(' / '),
        ) +
        '</description><pubDate>' +
        esc(new Date(e.first_published_at ?? e.published_at).toUTCString()) +
        '</pubDate></item>'
      );
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>イベント共有鯖</title><link>' +
    esc(root) +
    '</link><description>承認済みの公開技術イベント（最大200件）</description>' +
    items +
    '</channel></rss>'
  );
}
export async function feed(request, env, type) {
  const c = siteConfigForRequest(env, request),
    h = {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type':
        type === 'ics' ? 'text/calendar; charset=utf-8' : 'application/rss+xml; charset=utf-8',
    };
  if (!c.enabled || !c.url) return new Response('Not found', { status: 404, headers: h });
  try {
    const rows = await catalog(env.EVENTS_DB, { communityOnly: true }).list({
      limit: 200,
      when: type === 'rss' ? 'upcoming' : 'calendar',
      sort: type === 'rss' ? 'new' : 'date',
    });
    return new Response(type === 'ics' ? calendar(rows, c.url) : rss(rows, c.url), { headers: h });
  } catch {
    return new Response('Unavailable', { status: 503, headers: h });
  }
}
