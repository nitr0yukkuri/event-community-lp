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
