# Catalog read release: Pages → Site

Scope: #52 / #61 / #79. The public URL remains the existing Pages site.
This is a code/configuration example, not a live release. Catalog flags stay
off. Do not enable AI, MCP, Publisher, legacy Discord intake or write routes.

## One public read path

When runtime `CATALOG_ENABLED=true`, Pages forwards only catalog GET/HEAD
requests (list, curated category, detail, public API, report, feed and sitemap)
through the fixed `CATALOG_SITE` service binding to the existing Site Worker.
No Pages D1 binding is needed for those reads. No direct-read or network URL
fallback is allowed. Missing/failed binding returns 503, with no caching.
The incoming origin must equal the validated runtime `PUBLIC_SITE_URL` in
both Workers. A preview or direct workers.dev catalog request returns 404;
ordinary assets, member-count relay and the disabled catalog/static sitemap
retain their old behavior. AI is a separate feature controlled by
`NATURAL_SEARCH_ENABLED` and remains disabled.

The internal request preserves the canonical URL, path, query and GET/HEAD
method; it does not copy caller headers (including authorization, cookies,
IP or forwarded host), and redirect following is disabled. Root applies
the canonical catalog renderer and response finalizer once. The shared
public repository and occurrence-grant verification remain the only
catalog read model. There is no new public route, Worker, database or
Durable Object.

Before D1, the Site runtime requires native rate-limit bindings with
two shared keys, not a user ID, IP, identifier or query:

- `CATALOG_RATE_LIMIT`: interactive list/detail/API/category, 30/minute.
- `CATALOG_BULK_RATE_LIMIT`: summary/report/feeds/sitemap, 5/minute.

The example configuration reserves separate namespaces, which operators
must verify are unused in the target account before enabling. Denial yields
429 with Retry-After 60. Missing, malformed or failed binding yields 503.
Neither rejection touches D1. These deliberately conservative shared
per-location counters may throttle legitimate concurrent visitors, and
Cloudflare documents that they are approximate, eventually consistent
and not a global usage or spend cap. Start with the smallest verified
catalog and measure aggregate platform metrics before changing limits.

[Pages service bindings](https://developers.cloudflare.com/pages/functions/bindings/#service-bindings)
and [Workers service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
allow same-account calls without exposing another route.
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
documents that a service-binding call does not incur another request fee on
the current pricing model, but both Workers' execution CPU is included;
Pages Functions and Workers Free request quotas are shared, and D1 still
meters rows read. This is not a promise of zero cost or separately measured
production latency. The
[rate-limit binding documentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
explains the per-location behavior. Do not treat app limits as equivalent to
account WAF on a custom zone; confirm applicable platform protections and
Free-plan limits before release.

## Separate release approval

1. Review code, integration tests and existing canonical schema fingerprint.
   Verify the one intended official event's policy, proof and review/grant;
   no legacy URL-only or Discord-derived grant backfill.
2. Confirm current Site and Pages deployments, exact canonical account/DB
   binding on the Site only, canonical origin, existing Free-plan resource
   usage and applicable protections. Verify no prior native rate-limit
   namespace collides. No extra paid plan, token or resource.
3. Prepare the Site's reviewed binding/settings while catalog disabled.
   Prepare Pages production service binding to the existing Site Worker and
   canonical URL; do not bind a new D1 on Pages. Test the isolated deployment
   first and verify the Pages project will fail closed on Function quota
   exhaustion rather than fall back to static catalog content.
4. Release only after verified grant and explicit activation approval:
   configure both runtime catalog flags and the Pages build
   `PUBLIC_CATALOG_ENABLED` consistently. Keep indexing and AI/MCP off.
   Verify canonical listing/API/detail/feed/HEAD, negative alias hosts,
   absence of private data, and member/home unchanged. Do not infer launch
   from build success; check actual canonical HTTP. Do not use a public
   load test to force 429.
5. Rollback: disable both runtime flags and the Pages build flag, and
   redeploy the disabled version. Revoke the exact occurrence through the
   existing reviewed writer if the event must be withdrawn. Never re-enable
   the legacy publication view or roll DB state back wholesale for a
   single record. Verify public reads are hidden and member/home remain
   available.

## Verification

`npm test` checks fixed routing, caller-header removal, failures before D1,
and unchanged disabled/noncatalog paths.
`npm run check:pages-compat` compiles the actual Pages routing and runs
a real local service binding to the bundled Site Worker with disposable
D1 and synthetic grants; it exercises canonical/alias, GET/HEAD, native
rate limits and revocation without outbound requests or production data.
