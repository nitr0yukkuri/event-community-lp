const ENDPOINT = 'https://connpass.com/api/v2/events/';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_EVENTS = 100;

export class ConnpassApiError extends Error {
  constructor(code, { retryAfterMs = 0, diagnostic = null } = {}) {
    super(code);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
    this.diagnostic = diagnostic;
  }
}

export function canonicalConnpassEventUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (
    host !== 'connpass.com' &&
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+connpass\.com$/.test(host)
  )
    return null;
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.href.includes('?') ||
    url.hash ||
    url.href.includes('#') ||
    !/^\/event\/\d+\/?$/.test(url.pathname)
  )
    throw new ConnpassApiError('invalid_event_url');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

function boundedIds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const ids = raw.split(',').map((id) => id.trim());
  if (ids.length > 100 || ids.some((id) => !/^\d{1,16}$/.test(id)))
    throw new ConnpassApiError('invalid_target');
  return [...new Set(ids)];
}

export function connpassSearchUrl({ keyword = '', eventIds = '' } = {}) {
  const term = typeof keyword === 'string' ? keyword.trim() : '';
  if (term.length > 100 || /[\u0000-\u001f\u007f]/.test(term))
    throw new ConnpassApiError('invalid_target');
  const ids = boundedIds(eventIds);
  if (Boolean(term) === Boolean(ids.length)) throw new ConnpassApiError('invalid_target');

  const url = new URL(ENDPOINT);
  if (term) url.searchParams.set('keyword', term);
  else url.searchParams.set('event_id', ids.join(','));
  url.searchParams.set('start', '1');
  url.searchParams.set('count', String(MAX_EVENTS));
  return url;
}

function retryDelay(value, now = Date.now()) {
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(delay) ? Math.max(0, Math.min(86400000, delay)) : 0;
}

async function readJson(response) {
  const length = response.headers.get('content-length');
  if (length && Number(length) > MAX_RESPONSE_BYTES)
    throw new ConnpassApiError('response_too_large');
  const reader = response.body?.getReader();
  if (!reader) throw new ConnpassApiError('invalid_response');

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ConnpassApiError('response_too_large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    if (error instanceof ConnpassApiError) throw error;
    throw new ConnpassApiError('invalid_response');
  } finally {
    reader.releaseLock();
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new ConnpassApiError('invalid_response');
  }
}

export async function fetchConnpassEvents({
  apiKey,
  keyword = '',
  eventIds = '',
  request = fetch,
} = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new ConnpassApiError('missing_key');
  const url = connpassSearchUrl({ keyword, eventIds });

  let response;
  try {
    response = await request(url, {
      method: 'GET',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'event-community-lp/1.0 (+https://github.com/nitr0yukkuri/event-community-lp)',
        'X-API-Key': apiKey,
      },
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    // Keep only a small class label; runtime messages may include request data.
    const diagnostic =
      error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? 'timeout'
        : error?.name === 'TypeError'
          ? 'fetch_type_error'
          : 'transport';
    throw new ConnpassApiError('unavailable', { diagnostic });
  }

  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const delay = retryDelay(response.headers.get('retry-after'));
    if (response.status === 401 || response.status === 403)
      throw new ConnpassApiError('unauthorized', {
        retryAfterMs: 86400000,
        diagnostic: `http_${response.status}`,
      });
    if (response.status === 429)
      throw new ConnpassApiError('rate_limited', { retryAfterMs: delay || 86400000 });
    if (response.status >= 500)
      throw new ConnpassApiError('unavailable', {
        retryAfterMs: delay,
        diagnostic: `http_${response.status}`,
      });
    throw new ConnpassApiError('request_rejected', { retryAfterMs: delay });
  }

  const data = await readJson(response);
  if (
    !data ||
    !Array.isArray(data.events) ||
    data.events.length > MAX_EVENTS ||
    data.events.some((event) => !event || typeof event !== 'object' || Array.isArray(event))
  )
    throw new ConnpassApiError('invalid_response');

  return {
    events: data.events,
    resultsAvailable:
      Number.isSafeInteger(data.results_available) && data.results_available >= data.events.length
        ? data.results_available
        : null,
    resultsReturned: data.events.length,
  };
}
