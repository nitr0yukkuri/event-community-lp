# Deployment (not yet verified in production)

## Initial rollout: Workers Static Assets

Deploy the static Astro LP first to the existing `event-community-lp` Worker. The root Wrangler configuration has a read-only Worker entry point with Static Assets and route adapters. It binds the production event D1 and member-count KV, while catalog activation remains disabled until its release gates are met. Existing static LP remains usable.

Workers Builds settings:
- Production branch: `main`; root directory: `/`
- Build command: `npm run build`; deploy command: `npx wrangler deploy`
- Build variables: `NODE_VERSION=22`, a verified `PUBLIC_DISCORD_INVITE_CODE`, `PUBLIC_INDEXABLE=false`, `PUBLIC_CATALOG_ENABLED=false`.
- Do not enable indexing until the actual HTTPS origin is verified. Keep the catalog disabled until its Worker routes, D1 and release gates are ready.

Production includes checked-in WebGPU WASM built from graphics/ using Rust 1.100.1 and wasm-pack 0.15.1. CI rebuilds the files and fails if they differ from the committed assets. When changing graphics sources, regenerate the four public/wasm/graphics files with the pinned toolchain and commit them. WebGPU requires a compatible browser and device; the page retains its static fallback.

Local verification without deploying:

```sh
npm ci
npm run build
npx wrangler deploy --dry-run
npx wrangler dev
```

Check the homepage, guide pages, invite, static assets, custom 404 status and noindex metadata on the actual deployment. `/api/members` reports unavailable without its KV binding and catalog routes are disabled until the D1 binding and release flags are configured; the LP retains its dated member-count fallback. Pages routing metadata is excluded from Workers uploads by `public/.assetsignore`. Do not publish an unverified invite or claim live member counts.

## Existing Pages-based backend runbook (legacy / not deployed)

The following is retained for the existing implementation and local verification while dynamic routes are migrated. The local Pages integration and build checks copy the Pages project into a disposable directory outside the repository because Pages rejects custom config paths. This avoids discovering the root Workers Static Assets configuration. Do not create a new Pages production deployment for the initial Workers rollout. Use the Worker entry point for staging and production after testing.

1. Verify the public invitation and use the same code for PUBLIC_DISCORD_INVITE_CODE (Astro build) and DISCORD_INVITE_CODE (Worker config).
2. Create a KV namespace via Cloudflare dashboard or Wrangler. Copy workers/member-count/wrangler.example.toml to wrangler.toml and replace the namespace ID. Do not commit account secrets.
3. Deploy the member-count Worker from its directory with Wrangler (e.g. npx wrangler deploy); schedule every 30 minutes. Verify a successful refresh in logs and KV.
4. Create a Pages project connected to this repository. Build command: npm run build:wasm && npm run build; output dist. Use Node 22, Rust stable with wasm32-unknown-unknown and wasm-pack; if Pages build image cannot provide them, build in GitHub Actions and use Wrangler direct upload instead. Configure PUBLIC_DISCORD_INVITE_CODE as build variable.
5. In Pages Functions bind MEMBERS_KV to the same namespace (separate preview bindings are recommended). Confirm /api/members returns a valid approximate count or 503 when no snapshot exists.
6. Verify invitation and actual GPU on desktop/mobile, no-JS, reduced motion, API failure, and fallback before sharing. Do not publish an unverified invite.

Cloudflare Pages Functions and cron Worker are separate deployment units; the Worker has no public HTTP API. Check actual plan quotas. No deployment credentials have been configured by this commit.

## Search launch gate
- Set PUBLIC_SITE_URL to the actual HTTPS origin (no path/query). Set PUBLIC_INDEXABLE=true only for the verified production deployment with a valid invite; leave false in previews. Without these settings the HTML is noindex, and sitemap is empty. Check actual production HTTP headers and HTML after deployment. Cloudflare Pages previews normally send X-Robots-Tag: noindex. Redirect alternate production hostnames to the canonical host if applicable.
- Validate /robots.txt, /sitemap.xml, /404.html behavior, WebSite JSON-LD, and submit sitemap in Google Search Console after verifying ownership. See docs/seo.md.

## Publisher (optional)
Follow docs/publisher.md. Static Astro builds do not require EVENTS_DB. Enable catalog navigation at build with PUBLIC_CATALOG_ENABLED=true only after Pages Functions and the runtime CATALOG_ENABLED=true/D1 binding are verified. Configure PUBLIC_SITE_URL, PUBLIC_INDEXABLE and PUBLIC_DISCORD_INVITE_CODE as runtime variables as well as build variables. Keep preview bindings and production bindings separate. No shared public HTTP endpoint can write events.

## Required production abuse controls (not deployed)
Before enabling catalog, configure Cloudflare zone WAF/rate limiting for dynamic event/category/API/feed/sitemap routes, inspect default pages.dev and preview access paths, and test that alternate hosts cannot bypass controls. Bound request rates according to measured D1 rows read, not only HTTP request count. Review verified crawler behavior and quota alerts; do not add an in-memory limiter that resets per isolate or promise that a WAF rule is deployed. Keep catalog off until production controls and recovery have been verified. https://developers.cloudflare.com/waf/rate-limiting-rules/

## Community-only catalog
Apply migration 0014 before enabling catalog. Public HTML, APIs, sitemap, feeds and MCP read the intersection of approved events and trusted shared official URLs. Never backfill sharing evidence from research drafts. Use the separate community-ingress Worker and opt-in Discord bridge as documented in community-sharing.md. Existing static LP remains usable with the catalog disabled.

Dynamic site deployment example: workers/site/wrangler.example.jsonc (copy locally; replace placeholder IDs, use verified origin and invite, keep disabled until verified). Build with PUBLIC_CATALOG_ENABLED=true only when runtime CATALOG_ENABLED and staging D1 are ready. The root build uses assets-first for ordinary static pages and Worker-first only for API/catalog/feed/sitemap routes. Do not overwrite actual environment bindings when deploying; review Wrangler configuration and dashboard before release. See https://developers.cloudflare.com/workers/static-assets/binding/ .

Static fallback count is a dated approximation from the public GitHub profile badge (2026-12-10, 221; source commit 161cb0af8f5d4ec5be01604fe3aae3d3e7653d53). The actual member API overrides it only with a valid snapshot. CI catalog previews use synthetic data and enable PUBLIC_CATALOG_ENABLED for browser coverage; this does not change production flags.


## Production resources (configured)
- D1 event-community-catalog: all 15 migrations applied. Catalog and natural search remain disabled until community consent, trusted sharing, review, production abuse controls and recovery are verified.
- KV event-community-members: shared by the site and the scheduled event-community-member-count Worker. Deploy workers/member-count/wrangler.production.toml and verify /api/members after releases.
- The production site remains noindex until the search launch gate is verified.
