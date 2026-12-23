import { classifyOfficial } from '../catalog/taxonomy.mjs';
import { extractFromSource } from './source-adapters.mjs';
import { fetchOfficial } from '../sources/official.mjs';
// No Discord content, arbitrary HTML execution, AI, or public write access.
export async function processOne(
  service,
  { policy, request = fetch, adapters = [], clock = Date.now } = {},
) {
  const job = await service.claim();
  if (!job) return { status: 'idle' };
  const host = new URL(job.canonical_url).hostname.toLowerCase().replace(/\.+$/, '');
  if (host === 'connpass.com' || host.endsWith('.connpass.com')) {
    const changed = await service.fail(job, 'unsupported', false);
    return { status: changed ? 'failed' : 'stale' };
  }
  if (!(await service.reserveHost(job))) return { status: 'deferred' };
  let fetched;
  try {
    fetched = await fetchOfficial(job.canonical_url, policy, request);
  } catch (e) {
    if (e.retryAfterMs) await service.deferHost(job, e.retryAfterMs);
    const changed = await service.fail(
      job,
      e.code ?? 'unavailable',
      e.retryable ?? true,
      e.retryAfterMs ?? 0,
    );
    return { status: changed ? 'retry_or_failed' : 'stale' };
  }
  let extracted;
  try {
    extracted = extractFromSource(fetched, adapters);
  } catch (e) {
    const changed = await service.fail(job, e?.code === 'too_large' ? 'too_large' : 'unsupported');
    return { status: changed ? 'failed' : 'stale' };
  }
  const { events, method, fieldPaths } = extracted;
  if (!events.length) {
    const changed = await service.fail(job, 'no_event');
    return { status: changed ? 'no_event' : 'stale' };
  }
  const candidates = events.map((e) => ({
    fields: {
      name: e.name,
      start: e.start,
      end: e.end,
      event_status: e.eventStatus,
      venue_name: e.venue_name ?? null,
      organizer: e.organizer ?? null,
      attendance_mode: e.attendance_mode ?? null,
      offer_price: e.offer_price ?? null,
      offer_currency: e.offer_currency ?? null,
    },
    provenance: { url: fetched.url, method, checked_at: new Date(clock()).toISOString() },
    field_sources: Object.fromEntries(
      Object.entries({
        name: e.name,
        description: e.description,
        start: e.start,
        end: e.end,
        event_status: e.eventStatus,
        venue_name: e.venue_name,
        organizer: e.organizer,
        attendance_mode: e.attendance_mode,
        offer_price: e.offer_price,
        offer_currency: e.offer_currency,
      })
        .filter(([, v]) => v != null)
        .map(([key]) => [key, { url: fetched.url, method, field: fieldPaths[key] }]),
    ),
    classification: classifyOfficial({ name: e.name ?? '', description: e.description ?? '' }),
    missing: [
      'category confirmation',
      'format',
      'venue',
      'registration',
      'fee',
      'student support',
      'public access',
    ],
    requiresReview: true,
  }));
  const result = { candidates, ambiguous: candidates.length !== 1, requiresReview: true };
  if (JSON.stringify(result).length > 24000) {
    const changed = await service.fail(job, 'result_too_large');
    return { status: changed ? 'failed' : 'stale' };
  }
  const changed = await service.complete(job, result);
  return { status: changed ? 'review' : 'stale' };
}
