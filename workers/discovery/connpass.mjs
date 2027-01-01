import { classifyOfficial } from '../../shared/catalog/taxonomy.mjs';
import {
  ConnpassApiError,
  canonicalConnpassEventUrl,
  connpassSearchUrl,
  fetchConnpassEvents,
} from '../../shared/sources/connpass-api.mjs';

const POLL_INTERVAL = 60 * 60 * 1000;
const DAILY_LIMIT = 24;
const RETRY_PAUSE = 24 * 60 * 60 * 1000;
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const bounded = (value, max) =>
  typeof value === 'string' && value.trim().length ? value.trim().slice(0, max) : null;
const timestamp = (value) => {
  const raw = bounded(value, 80);
  if (!raw || !ISO_TIMESTAMP.test(raw) || !Number.isFinite(Date.parse(raw))) return null;
  return raw;
};

function eventUrl(value) {
  try {
    return canonicalConnpassEventUrl(value);
  } catch {
    return null;
  }
}

function fieldSource(url, field) {
  return { url, method: 'connpass-api-v2', field };
}

function toCandidate(event, checkedAt) {
  const url = eventUrl(event.url);
  const name = bounded(event.title, 300);
  if (!url || !name) return null;

  const start = timestamp(event.started_at);
  let end = timestamp(event.ended_at);
  if (start && end && Date.parse(end) < Date.parse(start)) end = null;
  const place = bounded(event.place, 300);
  const address = bounded(event.address, 300);
  const venue = place ?? address;
  const organizer = bounded(event.group?.title, 200);
  const summary = bounded(event.catch, 500) ?? '';
  const missing = [
    'カテゴリ確認',
    '開催形式',
    '申込状況',
    '開催状況',
    '申込期限',
    '参加費',
    '学生支援',
    '公開範囲',
    '対象',
    '懇親会',
  ];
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
  if (venue) field_sources.venue_name = fieldSource(url, place ? 'place' : 'address');
  if (organizer) field_sources.organizer = fieldSource(url, 'group.title');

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
  if (!apiKey) return { status: 'unconfigured' };

  const quota = { intervalMs: POLL_INTERVAL, dailyLimit: DAILY_LIMIT };
  try {
    const availability = await service.providerRequestDue('connpass', quota);
    if (!availability.due) return { status: 'deferred', reason: availability.reason };
  } catch {
    // No provider call when the advisory lookup is unavailable.
    return { status: 'quota_lookup_failed' };
  }

  let sharedEventIds;
  try {
    sharedEventIds = await service.sharedConnpassEventIds(Math.floor(clock() / POLL_INTERVAL));
  } catch {
    return { status: 'target_lookup_failed' };
  }
  if (!Array.isArray(sharedEventIds)) return { status: 'target_lookup_failed' };
  const validIds = sharedEventIds.filter(
    (id) =>
      typeof id === 'string' &&
      id.length > 0 &&
      id.length <= 16 &&
      [...id].every((char) => char >= '0' && char <= '9'),
  );
  const eventIds = [...new Set(validIds)].slice(0, 100).join(',');
  if (!eventIds) return { status: 'no_shared_urls' };

  try {
    connpassSearchUrl({ eventIds });
  } catch (error) {
    return { status: error instanceof ConnpassApiError ? error.code : 'invalid_target' };
  }

  const slot = await service.reserveProviderRequest('connpass', quota);
  if (!slot.reserved) return { status: 'deferred', reason: slot.reason };

  let response;
  try {
    response = await fetchConnpassEvents({ apiKey, eventIds, request });
  } catch (error) {
    const code = error instanceof ConnpassApiError ? error.code : 'unavailable';
    const longPause = [
      'rate_limited',
      'unauthorized',
      'request_rejected',
      'invalid_response',
      'response_too_large',
    ].includes(code);
    const retryAfterMs = Math.max(0, Number(error?.retryAfterMs) || 0);
    const deferMs = Math.max(retryAfterMs, longPause ? RETRY_PAUSE : 0);
    if (deferMs > 0) await service.deferProviderRequest('connpass', deferMs);
    const diagnostic =
      error instanceof ConnpassApiError &&
      (['transport', 'timeout', 'fetch_type_error'].includes(error.diagnostic) ||
        (typeof error.diagnostic === 'string' &&
          /^http_(?:401|403|5\d{2})$/.test(error.diagnostic)))
        ? error.diagnostic
        : null;
    return diagnostic ? { status: code, diagnostic } : { status: code };
  }

  const requestedIds = new Set(eventIds.split(','));
  const checkedAt = new Date(clock()).toISOString();
  const items = response.events
    .filter((event) => {
      const url = eventUrl(event.url);
      if (!url) return false;
      const id = new URL(url).pathname.split('/')[2];
      return requestedIds.has(id);
    })
    .map((event) => toCandidate(event, checkedAt))
    .filter(Boolean);
  const candidateIds = new Set(items.map((item) => new URL(item.url).pathname.split('/')[2]));
  const retryIds = [...requestedIds].filter((id) => !candidateIds.has(id));
  let saved;
  try {
    saved = await service.importReviewCandidates(items);
    // Reconcile every requested ID after the import. The D1 method only inserts
    // RETRY when no review or terminal state exists, so capacity/duplicate skips
    // are backed off while successfully saved candidates stay REVIEW.
    await service.markConnpassRetry([...requestedIds]);
  } catch {
    return {
      status: 'storage_failed',
      returned: response.resultsReturned,
      skipped: response.events.length - items.length,
      missing: retryIds.length,
    };
  }
  const partial =
    response.events.length === 100 ||
    retryIds.length > 0 ||
    (response.resultsAvailable !== null && response.resultsAvailable > response.events.length);
  return {
    status: partial ? 'partial' : 'imported',
    imported: saved.imported,
    returned: response.resultsReturned,
    skipped: response.events.length - items.length,
    missing: retryIds.length,
  };
}
