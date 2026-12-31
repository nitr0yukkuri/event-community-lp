// Bundled only into the local comparison Worker; never published.
import { handleSite } from '../workers/site/index.mjs';
import { handleWeb } from '../workers/web/index.mjs';
import { fixtureSiteEnv, SITE_FIXTURE_ORIGIN } from './site-fixture-bindings.mjs';

export default {
  async fetch(request, env) {
    if (request.method !== 'GET') return new Response('Unsupported method', { status: 405 });
    // Match the existing local Node bridge's internal origin.
    const url = new URL(request.url);
    const internal = new Request(new URL(url.pathname + url.search, SITE_FIXTURE_ORIGIN), {
      method: 'GET',
      headers: { accept: request.headers.get('accept') || '*/*' },
    });
    const diagnostics =
      env.PERF_NATIVE_DIAGNOSTICS === 'true' && request.headers.get('X-Perf-Metrics') === 'true';
    const bindings = fixtureSiteEnv(env, diagnostics ? 'true' : '');
    if (!diagnostics) return handleSite(internal, bindings);

    // An isolated, explicitly opted-in probe uses the existing D1 metadata adapter.
    // This is not the normal timed native performance path.
    let metrics;
    const response = await handleWeb(internal, bindings, (line) => {
      try {
        metrics = JSON.parse(line);
      } catch {}
    });
    if (!metrics) return response;
    const headers = new Headers(response.headers);
    headers.set('X-Perf-Worker-Duration-Ms', String(metrics.duration_ms));
    headers.set('X-Perf-Db-Duration-Ms', String(metrics.db_duration_ms));
    headers.set('X-Perf-Db-Calls', String(metrics.db_calls));
    headers.set('X-Perf-Db-Rows-Read', String(metrics.db_rows_read));
    headers.set('X-Perf-Db-Metadata-Complete', String(metrics.db_metadata_complete));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
