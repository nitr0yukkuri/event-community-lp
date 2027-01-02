import { parse as parseHtml } from 'parse5';
// Manual opt-in per exact official HTTPS origin + approved path prefix. No generic proxy.
import { officialUrl } from '../catalog/domain.mjs';
const MAX_BYTES = 512 * 1024,
  MAX_SCRIPTS = 32,
  MAX_HTML_MARKERS = 10000,
  MAX_TAG_SPAN = 16384;
function rules(raw) {
  if (typeof raw !== 'string' || raw.length > 12000) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) || parsed.length > 30) return [];
  return parsed.filter((r) => {
    if (
      !r ||
      typeof r.origin !== 'string' ||
      typeof r.pathPrefix !== 'string' ||
      r.pathPrefix.length > 300
    )
      return false;
    try {
      const u = new URL(officialUrl(r.origin));
      return (
        u.origin === r.origin &&
        u.pathname === '/' &&
        r.pathPrefix.startsWith('/') &&
        !r.pathPrefix.includes('?') &&
        !r.pathPrefix.includes('#') &&
        !r.pathPrefix.includes('%') &&
        !r.pathPrefix.includes('..')
      );
    } catch {
      return false;
    }
  });
}
export function allowedSource(raw, policy) {
  const url = new URL(officialUrl(raw));
  // Validate the route as an upstream may interpret it, but never rewrite the
  // URL or compare a decoded path against the operator's raw prefix. Matrix
  // parameters, encoded delimiters and residual percent escapes are ambiguous
  // under different routers; require a manually reviewed public URL instead.
  const segments = url.pathname.split('/').map(decodeURIComponent);
  if (
    url.search ||
    /%2f|%5c|%2e/i.test(url.pathname) ||
    segments.some(
      (segment) =>
        /[\\/;=?#%\p{Cc}]/u.test(segment) ||
        /^(?:private|invite|secret|token|auth|authorization|share[-_]token|access[-_]token|api[-_]key|session|credential|credentials|password|signature|signed|login)$/i.test(
          segment,
        ),
    )
  )
    throw Error('source path not permitted');
  const allowed = rules(policy).some(
    (r) =>
      url.origin === r.origin &&
      (r.pathPrefix === '/' ||
        url.pathname === r.pathPrefix.replace(/\/$/, '') ||
        url.pathname.startsWith(r.pathPrefix.endsWith('/') ? r.pathPrefix : r.pathPrefix + '/')),
  );
  if (!allowed) throw Error('source not allowlisted');
  url.hash = '';
  return url.href;
}
async function boundedText(response) {
  const len = response.headers.get('content-length');
  if (len && Number(len) > MAX_BYTES) throw Error('source too large');
  const reader = response.body?.getReader();
  if (!reader) throw Error('empty response');
  let total = 0;
  const decoder = new TextDecoder();
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw Error('source too large');
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return body;
}
export class SourceError extends Error {
  constructor(code, retryable = false, retryAfterMs = 0) {
    super(code);
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}
export function retryDelay(value, now = Date.now()) {
  if (!value) return 0;
  const n = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(n) ? Math.max(0, Math.min(86400000, n)) : 0;
}
export async function fetchOfficial(raw, policy, request = fetch) {
  let url;
  try {
    url = allowedSource(raw, policy);
  } catch {
    throw new SourceError('invalid_source');
  }
  // connpass terms prohibit non-API crawling. An allowlist entry is not a
  // substitute for an approved API integration; do not send the request.
  const host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
  if (host === 'connpass.com' || host.endsWith('.connpass.com'))
    throw new SourceError('unsupported');
  let response;
  try {
    response = await request(url, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'text/html, application/xhtml+xml, application/json',
        'User-Agent': 'EventCommunityPublisher/0.1 (manual review)',
      },
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    throw new SourceError('unavailable', true);
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new SourceError(
      response.status === 429
        ? 'rate_limited'
        : response.status === 404
          ? 'not_found'
          : response.status === 401 || response.status === 403
            ? 'forbidden'
            : response.status >= 500
              ? 'unavailable'
              : 'unsupported',
      response.status === 429 || response.status >= 500,
      retryDelay(response.headers.get('retry-after')),
    );
  }
  const type = (response.headers.get('content-type') ?? '').toLowerCase().split(';')[0].trim();
  if (
    !['text/html', 'application/xhtml+xml', 'application/json', 'application/ld+json'].includes(
      type,
    )
  )
    throw new SourceError('unsupported');
  try {
    return { url, text: await boundedText(response), contentType: type };
  } catch (e) {
    throw new SourceError(
      e?.message === 'source too large' ? 'too_large' : 'unavailable',
      e?.message !== 'source too large',
    );
  }
}
const short = (v, max = 300) => (typeof v === 'string' && v.length <= max ? v : null);
const isEvent = (v) =>
  [v]
    .flat()
    .some(
      (t) =>
        typeof t === 'string' &&
        /(^|\/)(Event|BusinessEvent|EducationEvent|SocialEvent|Festival)$/.test(t),
    );
// A bounded preflight avoids parsing very complex pages or enormous tags. It
// is intentionally conservative: rejected pages need manual confirmation.
function guardMarkup(html) {
  let markers = 0,
    start = -1,
    quote = '';
  for (let i = 0; i < html.length; i++) {
    const c = html[i];
    // Count only real tag starts. A bare '<' in text or script (for example 'a < b')
    // is not parser work and must not make a legitimate page look too complex.
    if (start < 0) {
      if (c === '<' && /[A-Za-z!/?]/.test(html[i + 1] ?? '')) {
        if (++markers > MAX_HTML_MARKERS) throw new SourceError('too_large');
        start = i;
        quote = '';
      }
      continue;
    }
    if (i - start > MAX_TAG_SPAN) throw new SourceError('too_large');
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') start = -1;
  }
}
// Read actual attribute names and values instead of searching inside arbitrary
// attributes. Invalid or duplicate type attributes fail closed. This is a
// conservative scanner, not a general-purpose HTML parser.
function isJsonLdScript(attrs) {
  const attribute = /([^\s=\/>"'`<]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/gy;
  let pos = 0,
    type = null;
  while (pos < attrs.length) {
    const start = pos;
    while (pos < attrs.length && /\s/.test(attrs[pos])) pos++;
    if (pos === attrs.length) break;
    if (pos === start) return false;
    attribute.lastIndex = pos;
    const match = attribute.exec(attrs);
    if (!match) return false;
    pos = attribute.lastIndex;
    if (match[1].toLowerCase() === 'type') {
      if (type !== null) return false;
      type = (match[2] ?? match[3] ?? match[4] ?? '').trim().toLowerCase();
    }
  }
  return type === 'application/ld+json';
}
export function extractCandidates(body, source, contentType) {
  // XHTML requires XML parsing rules. Do not reinterpret it as HTML.
  if (contentType === 'application/xhtml+xml') throw new SourceError('unsupported');
  // Conservative parser: JSON-LD is data only, never execute HTML or follow nested URLs.
  if (typeof body !== 'string' || body.length > MAX_BYTES) return [];
  const roots = [];
  if (/^\s*[\[{]/.test(body)) {
    try {
      roots.push(JSON.parse(body));
    } catch {}
  } else {
    // Parse HTML rather than interpreting script-like text inside comments,
    // textarea, attributes or inactive template contents as structured data.
    // Bound parser work on pathological markup before building a DOM. This can
    // reject unusually complex legitimate pages, which then require manual review.
    guardMarkup(body);
    const document = parseHtml(body, { sourceCodeLocationInfo: true });
    const nodes = [document];
    let scripts = 0;
    while (nodes.length && scripts < MAX_SCRIPTS) {
      const node = nodes.pop();
      if (node.tagName === 'script') {
        const tag = node.sourceCodeLocation?.startTag;
        // Only JSON-LD scripts count toward the limit: many unrelated analytics
        // scripts must not hide structured data. Total work stays bounded by guardMarkup.
        if (
          node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
          tag &&
          isJsonLdScript(body.slice(tag.startOffset + 7, tag.endOffset - 1))
        ) {
          scripts++;
          const text = (node.childNodes ?? [])
            .filter((x) => x.nodeName === '#text')
            .map((x) => x.value)
            .join('');
          try {
            roots.push(JSON.parse(text));
          } catch {}
        }
        continue;
      }
      // Template content is inert and is intentionally not traversed.
      const children = node.childNodes ?? [];
      for (let i = children.length - 1; i >= 0; i--) nodes.push(children[i]);
    }
  }
  const out = [],
    stack = roots.map((v) => ({ v, depth: 0 }));
  let inspected = 0;
  while (stack.length && inspected++ < 300 && out.length < 10) {
    const { v, depth } = stack.pop();
    if (!v || typeof v !== 'object' || depth > 8) continue;
    if (Array.isArray(v)) {
      for (const item of v.slice(0, 50)) stack.push({ v: item, depth: depth + 1 });
      continue;
    }
    if (isEvent(v['@type']))
      out.push({
        name: short(v.name),
        description: short(v.description, 2000),
        start: short(v.startDate, 80),
        end: short(v.endDate, 80),
        eventStatus: short(v.eventStatus),
        venue_name: short(v.location?.name),
        organizer: short(v.organizer?.name),
        attendance_mode: short(v.eventAttendanceMode),
        offer_price:
          typeof v.offers?.price === 'number' && Number.isFinite(v.offers.price)
            ? String(v.offers.price)
            : short(v.offers?.price, 80),
        offer_currency: short(v.offers?.priceCurrency, 10),
        source,
      });
    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item', 'subEvent'])
      if (v[key]) stack.push({ v: v[key], depth: depth + 1 });
  }
  return out;
}
