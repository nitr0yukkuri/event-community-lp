# Deployment (not yet performed)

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
