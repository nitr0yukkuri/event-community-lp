# Deployment (not yet performed)

1. Verify the public invitation and use the same code for PUBLIC_DISCORD_INVITE_CODE (Astro build) and DISCORD_INVITE_CODE (Worker config).
2. Create a KV namespace via Cloudflare dashboard or Wrangler. Copy workers/member-count/wrangler.example.toml to wrangler.toml and replace the namespace ID. Do not commit account secrets.
3. Deploy the member-count Worker from its directory with Wrangler (e.g. npx wrangler deploy); schedule every 30 minutes. Verify a successful refresh in logs and KV.
4. Create a Pages project connected to this repository. Build command: npm run build:wasm && npm run build; output dist. Use Node 22, Rust stable with wasm32-unknown-unknown and wasm-pack; if Pages build image cannot provide them, build in GitHub Actions and use Wrangler direct upload instead. Configure PUBLIC_DISCORD_INVITE_CODE as build variable.
5. In Pages Functions bind MEMBERS_KV to the same namespace (separate preview bindings are recommended). Confirm /api/members returns a valid approximate count or 503 when no snapshot exists.
6. Verify invitation and actual GPU on desktop/mobile, no-JS, reduced motion, API failure, and fallback before sharing. Do not publish an unverified invite.

Cloudflare Pages Functions and cron Worker are separate deployment units; the Worker has no public HTTP API. Check actual plan quotas. No deployment credentials have been configured by this commit.
