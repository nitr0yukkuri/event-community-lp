// Synthetic request environment shared by both local harnesses. No remote bindings.
export const SITE_FIXTURE_ORIGIN = 'https://community.example.net/';
export const LOCAL_PERF_ORIGIN = 'http://127.0.0.1:8788';
export const LOCAL_D1_ID = '00000000-0000-0000-0000-000000000000';
export const SYNTHETIC_SITE_VARS = Object.freeze({
  CATALOG_ENABLED: 'true',
  PUBLIC_INDEXABLE: 'true',
  PUBLIC_GUIDES_INDEXABLE: 'false',
  PUBLIC_SITE_URL: SITE_FIXTURE_ORIGIN,
  PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
  NATURAL_SEARCH_ENABLED: 'false',
  LLM_INTENT_ENABLED: 'false',
});

export function fixtureSiteEnv(bindings, perfMetrics = '') {
  return {
    ...bindings,
    ...SYNTHETIC_SITE_VARS,
    PERF_METRICS: perfMetrics,
    MEMBERS_KV: { get: async () => ({ count: 120, updatedAt: new Date().toISOString() }) },
    ASSETS: {
      fetch: async () =>
        new Response('Synthetic static asset', {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }),
    },
  };
}
