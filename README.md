# Event Community LP

技術イベント共有鯖の公式LP。2026-12-09時点で160人。

Astro static HTML + Rust/WASM + wgpu/WGSL compute/render + Dedicated Worker/OffscreenCanvas + Cloudflare Workers/KV + Pages.

## Local development
Node 22, Rust stable (wasm32-unknown-unknown), wasm-pack.
```sh
npm install
npm run build:wasm
npm run dev
```
Set PUBLIC_DISCORD_INVITE_CODE in .env to a verified public invitation code. No token needed. Without configuration the invitation is intentionally disabled. Static snapshot and fallback remain visible without WebGPU.

## Verification
```sh
cargo test --manifest-path graphics/Cargo.toml
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```
GPU tests are opt-in: GPU_TEST=1 npm run test:e2e. Do not treat static fallback tests as proof of GPU rendering. Build/runtime status: see Actions and Issues; deployment and real Discord verification are pending.

## Deployment
See [architecture](docs/architecture.md) and [deployment](docs/deployment.md). Cloudflare account resources and invite must be configured separately.

## Event Publisher (experimental, disabled by default)
Separate Discord HTTP Interactions Worker, versioned D1 catalog, public HTML and APIs served through Pages Functions. See [Publisher architecture and runbook](docs/publisher.md), [privacy draft](docs/publisher-privacy.md), and [Roadmap #39](https://github.com/nitr0yukkuri/event-community-lp/issues/39). No Discord conversations are automatically exported. Configure a dedicated staging Discord application before testing. Real deployment is not performed by these commits.

## AI discovery integrations (experimental)
See [MCP ADR and staging gate](docs/mcp.md) and [Agent Skills](skills/README.md). Three read-only MCP tools, disabled by default, limited legacy protocol profile; official SDK adoption and real-client verification outstanding. Skills are instructions only, no auto-install. No production endpoint or GEO uplift is claimed.
