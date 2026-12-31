import { createHash } from 'node:crypto';
import { LOCAL_PERF_ORIGIN } from './site-fixture-bindings.mjs';
import { siteApiRoutes } from './site-api-routes.mjs';

export const comparisonPlan = Object.freeze({
  rows: 100,
  order: Object.freeze(['bridge', 'native', 'native', 'bridge']),
  stages: Object.freeze([20, 40]),
  iterationsPerVU: 3,
  thinkMs: 1000,
  timeoutMs: 5000,
  maxSockets: 40,
});
// Warm every route in each round, then one diagnostic read of each route in
// the first occurrence of each mode. No 500-VU profile in this separate CI.
export function comparisonBudget(eventSlug) {
  const n = siteApiRoutes(eventSlug).length;
  return (
    comparisonPlan.order.length *
      (n +
        comparisonPlan.stages.reduce((sum, vu) => sum + vu * comparisonPlan.iterationsPerVU, 0)) +
    new Set(comparisonPlan.order).size * n
  );
}

export function localUrl(path) {
  const origin = new URL(LOCAL_PERF_ORIGIN);
  const url = new URL(path, origin);
  if (url.origin !== origin.origin || url.username || url.password || url.hash)
    throw new Error('only the local synthetic Site origin is allowed');
  return url;
}

// Validate every timed response. Fingerprint comparison is limited to the
// warm/diagnostic probes, to avoid extra hashing on the timed load generator.
export function checkResponse(route, body, status, fixture) {
  if (status !== 200 || typeof body !== 'string') return false;
  const kind = route[2];
  try {
    if (kind === 'summary') {
      const j = JSON.parse(body);
      return j.counts?.total === fixture.rows && Array.isArray(j.latest) && j.latest.length === 3;
    }
    if (kind === 'members') {
      const j = JSON.parse(body);
      return j.count === 120 && Number.isFinite(Date.parse(j.updatedAt)) && j.stale === false;
    }
    if (kind === 'list') {
      const j = JSON.parse(body);
      if (!Array.isArray(j.events) || !Number.isInteger(j.page) || typeof j.hasNext !== 'boolean')
        return false;
      return (
        j.events.every((e) => typeof e.slug === 'string') &&
        (['no_match', 'combined'].includes(route[0]) ? j.events.length === 0 : true)
      );
    }
    if (kind === 'detail') return JSON.parse(body).slug === fixture.eventSlug;
    if (kind === 'html') return body.toLowerCase().includes('<html');
    if (kind === 'rss') return body.includes('<rss');
    if (kind === 'calendar') return body.includes('BEGIN:VCALENDAR');
    if (kind === 'sitemap') return body.includes('<urlset');
  } catch {}
  return false;
}
export function fingerprint(route, response, fixture) {
  if (!checkResponse(route, response.body, response.status, fixture))
    throw new Error('invalid fixture response: ' + route[0]);
  let normalized = response.body;
  if (route[2] === 'members') {
    const parsed = JSON.parse(normalized);
    // The synthetic KV's response timestamp is the only expected runtime-varying body field.
    parsed.updatedAt = '<runtime>';
    normalized = JSON.stringify(parsed);
  }
  return {
    bytes: response.bytes,
    status: response.status,
    contentType: response.contentType,
    sha256: createHash('sha256').update(normalized, 'utf8').digest('hex'),
  };
}
const finite = (headers, name) => {
  const v = headers?.[name];
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
export function diagnosticMetrics(headers) {
  const complete = headers?.['x-perf-db-metadata-complete'];
  return {
    workerMs: finite(headers, 'x-perf-worker-duration-ms'),
    bridgeMs: finite(headers, 'x-perf-bridge-processing-ms'),
    bodyReadMs: finite(headers, 'x-perf-bridge-body-read-ms'),
    dbCalls: finite(headers, 'x-perf-db-calls'),
    // Partial metadata is reported as partial, never promoted to a full query sum.
    dbRowsReadKnown: finite(headers, 'x-perf-db-rows-read'),
    dbMetaMsKnown: finite(headers, 'x-perf-db-duration-ms'),
    dbMetadataComplete: complete === 'true' ? true : complete === 'false' ? false : null,
  };
}
export function trend(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const pct = (p) => (sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null);
  return {
    n: sorted.length,
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    max: sorted.at(-1) ?? null,
  };
}
