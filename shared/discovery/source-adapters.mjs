import { extractCandidates } from '../sources/official.mjs';
// Registry is code-owned, not user input. Adapters receive bounded public response
// data only; network access is outside this boundary. No provider-specific adapter
// is enabled without reviewed terms and fixtures. An adapter supplies origin,
// method, fieldPaths keyed by candidate field, and parse(text, url).
const outputFields = {
  name: 'name',
  description: 'description',
  start: 'start',
  end: 'end',
  event_status: 'eventStatus',
  venue_name: 'venue_name',
  organizer: 'organizer',
  attendance_mode: 'attendance_mode',
  offer_price: 'offer_price',
  offer_currency: 'offer_currency',
};
const jsonLdPaths = {
  name: 'name',
  description: 'description',
  start: 'startDate',
  end: 'endDate',
  event_status: 'eventStatus',
  venue_name: 'location.name',
  organizer: 'organizer.name',
  attendance_mode: 'eventAttendanceMode',
  offer_price: 'offers.price',
  offer_currency: 'offers.priceCurrency',
};
export function extractFromSource(fetched, adapters = []) {
  const origin = new URL(fetched.url).origin;
  const adapter = adapters.find((a) => a.origin === origin);
  // Provider adapters must identify the actual extraction method and source field
  // for every non-null value, including description used for classification.
  // Never label unreviewed adapter output as JSON-LD by default.
  const method = adapter ? adapter.method : 'json-ld';
  const fieldPaths = adapter ? adapter.fieldPaths : jsonLdPaths;
  if (
    typeof method !== 'string' ||
    !/^[a-z][a-z0-9._-]{0,63}$/.test(method) ||
    !fieldPaths ||
    typeof fieldPaths !== 'object' ||
    Array.isArray(fieldPaths)
  )
    throw Error('invalid adapter evidence');
  const rows = adapter
    ? adapter.parse(fetched.text, fetched.url, fetched.contentType)
    : extractCandidates(fetched.text, fetched.url, fetched.contentType);
  if (!Array.isArray(rows)) throw Error('invalid adapter output');
  const events = rows.slice(0, 10).filter((e) => e && typeof e === 'object' && !Array.isArray(e));
  for (const e of events)
    for (const [key, input] of Object.entries(outputFields))
      if (e[input] != null) {
        const path = Object.hasOwn(fieldPaths, key) ? fieldPaths[key] : null;
        if (
          typeof path !== 'string' ||
          !path.trim() ||
          path.length > 160 ||
          /[\x00-\x1f\x7f<>]/.test(path)
        )
          throw Error('missing field evidence');
      }
  return { events, method, fieldPaths };
}
