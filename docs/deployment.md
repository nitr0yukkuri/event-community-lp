# Deployment (not yet verified in production)

## Initial rollout: Workers Static Assets

Deploy the static Astro LP first to the existing `event-community-lp` Worker. The root Wrangler configuration has a read-only Worker entry point with Static Assets and route adapters. It binds the production event D1 and member-count KV, while catalog activation remains disabled until its release gates are met. Existing static LP remains usable.

Workers Builds settings:
- Production branch: `main`; root directory: `/`
- Build command: `npm run build`; deploy command: `npx wrangler deploy`
- Build variables: `NODE_VERSION=22`, a verified `PUBLIC_DISCORD_INVITE_CODE`, `PUBLIC_INDEXABLE=false`, `PUBLIC_GUIDES_INDEXABLE=false`, `PUBLIC_CATALOG_ENABLED=false`. Production analytics variables are optional and documented below.
- Do not enable indexing until the actual HTTPS origin is verified. Keep the catalog disabled until its Worker routes, D1 and release gates are ready.

Production includes checked-in WebGPU WASM built from graphics/ using Rust 1.100.1 and wasm-pack 0.15.1. CI rebuilds the files and fails if they differ from the committed assets. When changing graphics sources, regenerate the four public/wasm/graphics files with the pinned toolchain and commit them. WebGPU requires a compatible browser and device; the page retains its static fallback.

Local verification without deploying:

```sh
npm ci
npm run build
npx wrangler deploy --dry-run
npx wrangler dev
```

Check the homepage, guide pages, invite, static assets, custom 404 status and noindex metadata on the actual deployment. The root Worker's `/api/members` reports unavailable without its KV binding and catalog routes are disabled until the D1 binding and release flags are configured; the homepage does not display member counts. The Pages routing manifest is excluded from Workers uploads by `public/.assetsignore`. Do not publish an unverified invite or claim live member counts.

The member-count refresher is a separate scheduled Worker. Bind its `MEMBERS_KV` to the same namespace the Site Worker reads, deploy `workers/member-count/wrangler.production.toml`, and verify a successful refresh in logs and KV. The Site Worker serves `/api/members` from that snapshot; updating the scheduled refresher does not require a Pages Function deployment.

## Pages compatibility adapters (verification only)

`functions/` retains thin Cloudflare Pages adapters for compatibility. They do not replace the Site Worker as the catalog deployment target. `npm run check:pages-compat` compiles the adapters and exercises the member route in a local Workers runtime with synthetic upstream responses; `npm run test:d1` exercises dynamic HTTP routes through the Site Worker and its Static Assets binding. Do not create an additional Pages production deployment or enable catalog flags here.

The existing public Pages `GET /api/members` adapter uses only the fixed HTTPS aggregate endpoint `https://event-community-lp.tsaba.workers.dev/api/members`. It requires no Pages KV binding and sends a fresh GET without copying incoming headers, cookies, credentials, client IP headers or query parameters. Cloudflare still manages its own subrequest metadata. It never calls Discord, retries, or falls back to KV on Pages. Only a valid, dated aggregate is returned; stale remains explicit, errors return the same sanitized 503/no-store response, and the 3-second deadline includes upstream body consumption. Success preserves the upstream public cache policy (at most 60 seconds client / 300 seconds shared, reduced by Age and the freshness boundary); an unknown policy is no-store. No new edge cache or paid resource is configured, so each uncached Pages API request can invoke the Site Worker and its KV read once. The homepage still makes no member API request. After the reviewed Pages deployment, verify the actual public endpoint against the separate Site Worker over HTTPS; the local checks do not establish cross-host Cloudflare reachability.

## Search launch gate
- Set `PUBLIC_SITE_URL` to the actual HTTPS origin (no path/query). Set `PUBLIC_INDEXABLE=true` only for the verified production deployment with a valid invite; leave false in Wrangler previews and staging. Without these settings the HTML is noindex, and sitemap is empty. `PUBLIC_GUIDES_INDEXABLE` defaults to false; set it to true only after editorial review of every allowlisted guide. It takes effect only when `PUBLIC_INDEXABLE=true` and the invite is valid. Keep the build-time value aligned with the Site Worker runtime value so static and dynamic sitemaps agree. Check actual production HTTP headers and HTML after deployment. Redirect alternate production hostnames to the canonical host if applicable.
- Validate /robots.txt, /sitemap.xml, /404.html behavior, WebSite JSON-LD, and submit sitemap in Google Search Console after verifying ownership. See docs/seo.md.

## Analytics and Search Console

The analytics code is disabled when its IDs are empty. GA4 also requires an explicit operator settings-check flag, defaulting to off. This flag is not visitor consent. Configure production values only after choosing the public HTTPS origin and publishing the privacy notice on `/about/`, including the separate official event CTA and Discord invite click measurements and optional source parameter.

- Before enabling GA4, disable enhanced measurement for outbound clicks and site search in the GA4 stream, review all other automatically collected events and disclosures, and verify actual network requests with synthetic URLs/searches. Google can change property settings independently; an acknowledgement cannot enforce the dashboard configuration. Only after this review set `PUBLIC_GA4_PRIVACY_ACK=true` for static pages and `GA4_PRIVACY_ACK=true` for dynamic pages. Both default to off. See [Google Analytics Help](https://support.google.com/analytics/answer/9216061).
- In Workers Builds production build variables, set `PUBLIC_GA4_MEASUREMENT_ID` to the GA4 web stream ID (`G-...`), `PUBLIC_CF_WEB_ANALYTICS_TOKEN` to the token from Cloudflare Web Analytics, and `PUBLIC_GSC_VERIFICATION_TOKEN` to the Search Console HTML-tag verification value. Do not set these on preview builds.
- For dynamic catalog pages, set the matching `GA4_MEASUREMENT_ID` and `CF_WEB_ANALYTICS_TOKEN` values in the root Worker's `vars` in `wrangler.jsonc`. These identifiers are public client-side configuration, not credentials. The homepage and guide builds use the `PUBLIC_*` values.
- The custom GA4 configuration sends page views with the query string removed. It records `discord_invite_click` and, on approved event detail pages, `official_event_click`; both custom click payloads include the current page origin/path and destination hostname, not the full destination URL, search query, or fragment. Automatic events must be separately disabled and verified as above. Either custom event can be marked as a GA4 key event if desired. An invite click does not prove a Discord join, and an official event click does not prove registration or attendance.
- Cloudflare Web Analytics uses the manual RUM beacon. If automatic beacon injection is enabled for the same site in the Cloudflare dashboard, disable one of the two methods to prevent duplicate measurements.
- For a URL-prefix Search Console property, add its HTML-tag verification value as `PUBLIC_GSC_VERIFICATION_TOKEN`. A Domain property requires adding the exact TXT record Search Console gives you to the domain's DNS; this code cannot create or verify that record. After ownership is verified and the production sitemap is indexable, submit `https://<production-host>/sitemap.xml` in Search Console.
- After deployment, check GA4 Realtime/Tag Assistant, the Cloudflare Web Analytics dashboard, and Search Console's ownership and sitemap status. Search performance reports need time to collect data.

The current repository has no production origin or analytics property IDs configured, so these integrations remain inactive until those values and the Search Console property are supplied.

## Publisher (optional)
Follow [Publisher](publisher.md). Static Astro builds do not require `EVENTS_DB`. Enable catalog navigation at build with `PUBLIC_CATALOG_ENABLED=true` only after the Site Worker runtime `CATALOG_ENABLED` flag and D1 binding are verified in staging. Configure `PUBLIC_SITE_URL`, `PUBLIC_INDEXABLE`, `PUBLIC_GUIDES_INDEXABLE` and `PUBLIC_DISCORD_INVITE_CODE` as build and runtime variables. Keep preview, staging and production bindings separate. No public site HTTP endpoint can write events.

## Required production abuse controls (not deployed)
Before enabling catalog, configure Cloudflare zone WAF/rate limiting for dynamic event/category/API/feed/sitemap routes, inspect default pages.dev and preview access paths, and test that alternate hosts cannot bypass controls. Bound request rates according to measured D1 rows read, not only HTTP request count. Review verified crawler behavior and quota alerts; do not add an in-memory limiter that resets per isolate or promise that a WAF rule is deployed. Keep catalog off until production controls and recovery have been verified. https://developers.cloudflare.com/waf/rate-limiting-rules/

## Community-only catalog
Before enabling the catalog, verify the complete ordered migration history and schema through 0021 against the intended D1 binding. Public HTML, APIs, sitemap, feeds, Discord member search and MCP read `community_events`, not the internal approved `public_events` view. Migration 0020 requires the latest explicit occurrence/revision/publication-epoch grant; migration 0021 adds independently obtained official facts with a valid, manually reviewed source policy and proof plus explicit grant. Existing shared URL rows and research drafts must never automatically grant publication. Source policies start empty. Confirm that grant, revision changes, revoke, unpublish, and policy expiration/revocation are enforced on every public route. Use the opt-in Discord bridge as documented in [community sharing](community-sharing.md); the independently sourced route is described in [Editor](editor.md). Keep public flags off until the release and recovery checks in [catalog ledger reconciliation](catalog-ledger-reconciliation.md) pass. Never restore a URL-only publication view during recovery. Existing static LP remains usable with the catalog disabled.

Dynamic site deployment example: workers/site/wrangler.example.jsonc (copy locally; replace placeholder IDs, use verified origin and invite, keep disabled until verified). Build with PUBLIC_CATALOG_ENABLED=true only when runtime CATALOG_ENABLED and staging D1 are ready. The root build uses assets-first for ordinary static pages and Worker-first only for API/catalog/feed/sitemap routes. Do not overwrite actual environment bindings when deploying; review Wrangler configuration and dashboard before release. See https://developers.cloudflare.com/workers/static-assets/binding/ .

The homepage does not display a member count; the member snapshot API remains separate. CI catalog previews use synthetic data and enable PUBLIC_CATALOG_ENABLED for browser coverage; this does not change production flags.


## Production resources (configured)
- D1 event-community-catalog: the earlier migration observations are historical. The current repository schema is through 0021; production binding and ledger alignment must be reverified using [catalog ledger reconciliation](catalog-ledger-reconciliation.md) before activation. This document does not assert that any pending migration has been applied. Catalog and natural search remain disabled until community consent, trusted sharing, review, production abuse controls and recovery are verified.
- KV event-community-members: shared by the site and the scheduled event-community-member-count Worker. Deploy workers/member-count/wrangler.production.toml and verify /api/members after releases.
- The public Pages canonical is `https://techsaba.pages.dev/` and is indexable. The separate root Worker is `https://event-community-lp.tsaba.workers.dev/`; its Cloudflare `PUBLIC_INDEXABLE` value remains `false`, its sitemap is empty, and its build-time `PUBLIC_SITE_URL` is the Pages canonical. The account's Worker subdomain was migrated from `nitr0yukkuri.workers.dev` to `tsaba.workers.dev`; the old Worker Search Console property remains connected but no longer routes. Do not change the Pages canonical or indexability while documenting this Worker migration. Adding/verifying the Pages Search Console property and submitting the Pages sitemap remain separate account-side work.
