import { classifyOfficial } from '../../shared/catalog/taxonomy.mjs';
import {
  ConnpassApiError,
  connpassSearchUrl,
  fetchConnpassEvents,
} from '../../shared/sources/connpass-api.mjs';

const ORIGIN = 'https://connpass.com';
const POLL_INTERVAL = 60 * 60 * 1000;
const DAILY_LIMIT = 24;
const RETRY_PAUSE = 24 * 60 * 60 * 1000;
const bounded = (value, max) =>
  typeof value === 'string' && value.trim().length ? value.trim().slice(0, max) : null;

function eventUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.origin !== ORIGIN ||
      url.search ||
      url.hash ||
      !/^\/event\/\d+\/?$/.test(url.pathname)
    )
      return null;
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch {
    return null;
  }
}

function fieldSource(url, field) {
  return { url, method: 'connpass-api-v2', field };
}

function toCandidate(event, checkedAt) {
  const url = eventUrl(event.event_url);
  const name = bounded(event.title, 300);
  if (!url || !name) return null;

  const start = bounded(event.started_at, 80);
  const end = bounded(event.ended_at, 80);
  const venue = bounded(event.place, 300) ?? bounded(event.address, 300);
  const organizer = bounded(event.series?.title, 200);
  const summary = bounded(event.catch, 500) ?? '';
  const missing = ['カテゴリ確認', '開催形式', '申込期限', '参加費', '学生支援', '公開範囲'];
  if (!start) missing.push('開始日時');
  if (!end) missing.push('終了日時');
  if (!venue) missing.push('会場');

  const fields = {
    name,
    start,
    end,
    event_status: null,
    venue_name: venue,
    organizer,
    attendance_mode: null,
    offer_price: null,
    offer_currency: null,
  };
  const field_sources = { name: fieldSource(url, 'title') };
  if (start) field_sources.start = fieldSource(url, 'started_at');
  if (end) field_sources.end = fieldSource(url, 'ended_at');
  if (venue) field_sources.venue_name = fieldSource(url, event.place ? 'place' : 'address');
  if (organizer) field_sources.organizer = fieldSource(url, 'series.title');

  return {
    url,
    candidate: {
      fields,
      provenance: { url, method: 'connpass-api-v2', checked_at: checkedAt },
      field_sources,
      classification: classifyOfficial({ name, description: summary }),
      missing,
      requiresReview: true,
    },
  };
}

export async function pollConnpass(service, env, { request = fetch, clock = Date.now } = {}) {
  if (env.CONNPASS_API_ENABLED !== 'true') return { status: 'disabled' };
  const apiKey = typeof env.CONNPASS_API_KEY === 'string' ? env.CONNPASS_API_KEY.trim() : '';
  const keyword = typeof env.CONNPASS_KEYWORD === 'string' ? env.CONNPASS_KEYWORD.trim() : '';
  const eventIds = typeof env.CONNPASS_EVENT_IDS === 'string' ? env.CONNPASS_EVENT_IDS.trim() : '';
  if (!apiKey || (!keyword && !eventIds)) return { status: 'unconfigured' };

  try {
    connpassSearchUrl({ keyword, eventIds });
  } catch (error) {
    return { status: error instanceof ConnpassApiError ? error.code : 'invalid_target' };
  }

  const slot = await service.reserveProviderRequest('connpass', {
    intervalMs: POLL_INTERVAL,
    dailyLimit: DAILY_LIMIT,
  });
  if (!slot.reserved) return { status: 'deferred', reason: slot.reason };

  let response;
  try {
    response = await fetchConnpassEvents({ apiKey, keyword, eventIds, request });
  } catch (error) {
    const code = error instanceof ConnpassApiError ? error.code : 'unavailable';
    if (
      ['rate_limited', 'unauthorized', 'request_rejected', 'invalid_response', 'response_too_large'].includes(
        code,
      )
    )
      await service.deferProviderRequest(
        'connpass',
        Math.max(RETRY_PAUSE, error?.retryAfterMs ?? 0),
      );
    return { status: code };
  }

  const checkedAt = new Date(clock()).toISOString();
  const items = response.events.map((event) => toCandidate(event, checkedAt)).filter(Boolean);
  let saved;
  try {
    saved = await service.importReviewCandidates(items);
  } catch {
    return {
      status: 'storage_failed',
      returned: response.resultsReturned,
      skipped: response.events.length - items.length,
    };
  }
  const partial =
    response.resultsAvailable !== null && response.resultsAvailable > response.resultsReturned;
  return {
    status: partial ? 'partial' : 'imported',
    imported: saved.imported,
    returned: response.resultsReturned,
    skipped: response.events.length - items.length,
  };
}
