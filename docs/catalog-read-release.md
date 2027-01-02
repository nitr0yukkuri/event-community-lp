# Catalog read release: Pages → Site

Scope: #52 / #61 / #79. The public URL remains the existing Pages site.
This is a code/configuration proposal, not a live release. Catalog flags stay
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
the canonical catalog renderer and response finalizer once. When the Site succeeds with a noindex sitemap, Pages may preserve its exact prebuilt, indexable static home/about sitemap (no event entries) through the local asset binding. No fallback on rate-limit, unavailable or other error responses; unexpected static content is not reused. The shared
public repository and occurrence-grant verification remain the only
catalog read model. There is no new public route, Worker, database or
Durable Object.

Before D1, the Site runtime requires native rate-limit bindings with
two shared keys, not a user ID, IP, identifier or query:

- `CATALOG_RATE_LIMIT`: interactive list/detail/API/category, 30/minute.
- `CATALOG_BULK_RATE_LIMIT`: summary/report/feeds/sitemap, 5/minute.

The root config pins production namespace IDs 73015/73016. The example staging config uses distinct candidate IDs 73017/73018; their availability has not been verified. Same-account bindings sharing a namespace and key can share counters across Workers within a location. Before any remote staging or production deployment, verify the exact account-wide bindings and reserve separate unused namespaces; never re-use production IDs in staging or point a preview at production D1/KV. This proposal does not assert a live binding exists. Denial yields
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
describes same-account service-binding subrequests under the current pricing model. Confirm the applicable Free plan and absence of paid usage with the actual account before enabling; the no-additional-fee Service Binding pricing example is Standard-specific, so do not assume its exact Free request accounting. For conservative planning allow two request units per relayed dynamic read until account measurements clarify. Both Workers' execution CPU can still be included;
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
3. Resolve the separate sitemap/indexability gate. Today Pages is indexable while the Site runtime is not. The Site noindex sitemap is intentionally empty, so Pages preserves only its exact existing static home/about sitemap upon successful noindex response. Verify this matches the actual build, without silently indexing the pilot events; guides and dynamic indexing require separate review; keep catalog off until that plan is reviewed.
4. Prepare the Site's reviewed binding/settings while catalog disabled.
   Prepare Pages production service binding to the existing Site Worker and
   canonical URL; do not bind a new D1 on Pages. Test the isolated deployment
   first. Use the Pages project Settings → Runtime → Fail closed for production only after review, and read back the exact setting. On [Free quota exhaustion](https://developers.cloudflare.com/pages/functions/routing/#fail-open--closed), the included dynamic routes (including member API and sitemap) return a platform error rather than a static fallback. Ordinary static home/about and guides/assets are outside the checked-in Functions routes and should remain available, but verify the deployed artifact and normal member response before activation. Do not intentionally exhaust the account quota; no per-route fail-mode override is documented.
5. Release only after verified grant and explicit activation approval:
   configure both runtime catalog flags and the Pages build
   `PUBLIC_CATALOG_ENABLED` consistently. Keep catalog indexing and AI/MCP off; preserve existing static Pages indexability.
   Verify canonical listing/API/detail/feed/HEAD, negative alias hosts,
   absence of private data, and member/home unchanged. Do not infer launch
   from build success; check actual canonical HTTP. Do not use a public
   load test to force 429.
6. Rollback: disable both runtime flags and the Pages build flag, and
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
