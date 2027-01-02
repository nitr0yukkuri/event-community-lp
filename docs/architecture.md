# System architecture

## Runtime and data flow

As verified on 2027-01-02, the canonical public LP is [techsaba.pages.dev](https://techsaba.pages.dev/), with the home, about page, editorial guides and static sitemap served on Cloudflare Pages. The separate root Site Worker is [event-community-lp.tsaba.workers.dev](https://event-community-lp.tsaba.workers.dev/), using Workers Static Assets. Astro builds the static LP into `dist`; `workers/site/index.mjs` serves assets and routes catalog requests to site adapters. Existing Cloudflare Pages Functions under `functions/` are active route adapters on the canonical LP, not an additional deployment to create. The public catalog is disabled; Pages `/events/` and `/api/events` returned 404. The static sitemap and editorial guides are indexable on the canonical LP; this does not imply that the catalog or MCP is public.

```mermaid
flowchart TD
    Browser[Browser] --> Pages[Canonical Cloudflare Pages]
    Pages --> Assets[Astro static assets]
    Pages --> PageRoutes[Pages Functions]
    Browser --> Site[Separate Workers Static Assets / Site Worker]
    PageRoutes --> SiteAdapters[shared/site]
    PageRoutes -->|GET member snapshot only| Site
    Site --> SiteAdapters[shared/site]
    SiteAdapters --> CatalogRepo[shared/catalog repository]
    CatalogRepo --> D1[(Catalog D1)]
    Discord[Discord interaction] --> Publisher[Publisher Worker]
    Publisher --> CatalogRepo
    Editor[Private editorial Worker] --> CatalogRepo
    Bridge[Opt-in Discord bridge] --> Ingress[Community ingress Worker]
    Ingress --> Discovery[Discovery service and scheduled Worker]
    Discovery --> D1
    MCP[MCP Worker, disabled by default] -. read-only .-> CatalogRepo
    Profile[Same-owner GitHub profile updater] --> InviteAPI[Discord invite API]
    Profile --> Snapshot[Public profile JSON]
    MemberCron[Member-count scheduled Worker: #240 code] --> Snapshot
    MemberCron --> KV[(Member snapshot KV)]
    Site --> KV
```

The diagram describes code paths, not proof that production credentials, Discord permissions, or source agreements have been configured. Catalog, indexing, natural search, MCP, Publisher, Discovery, Editor, and community ingress remain independently gated. Keep catalog and other unreleased feature flags disabled until the release checks in [deployment](deployment.md) are complete. Canonical static-site indexing is already enabled.

The member refresh redesign in [PR #240](https://github.com/nitr0yukkuri/event-community-lp/pull/240) is merged: the scheduled worker imports the same owner's existing public profile aggregate, retaining its observation timestamp and explicit staleness instead of calling Discord directly. As of the 2027-01-02 deployment check, the dedicated Member-count Worker still ran the old direct-fetch version; the new code has not been verified in production. Pages and the root Site Worker served the same existing stale KV snapshot. Deployment of the dedicated worker and its subsequent scheduled refresh must be verified separately; do not infer a successful refresh from the merge, from Pages deployment, or from a cron success label.

## Component ownership

| Component | Responsibility | Data access |
| --- | --- | --- |
| Astro `src/` | Static pages and build-time routes | No runtime database access |
| `workers/site` | Static asset fallback and public HTTP route dispatch | Reads through catalog repository; reads member snapshot from KV |
| `shared/site` | Site configuration, HTML rendering, catalog pages, feeds, member response | Calls catalog repository or snapshot model |
| `shared/catalog` | Event validation, review rules, repository operations and public projections | Owns catalog data behavior |
| `shared/discovery` | Candidate lifecycle and bounded extraction workflow | Discovery tables in catalog D1 |
| Publisher / Editor Workers | Authenticated editorial commands and review operations | Shared catalog repository and D1 |
| Community ingress Worker | Authenticated, rate-limited event URL sharing | Discovery service and community-sharing table |
| MCP Worker | Read-only search tools and budget enforcement | Shared catalog repository; disabled by default |
| Member-count Worker | Scheduled import of existing public profile snapshot (merged design; production cutover not verified) | Fixed same-owner public GitHub JSON and member KV |
| Pages Functions | Canonical LP route adapters; membership GET proxy | Shared site read path; read-only aggregate endpoint, no Pages KV binding |
| `migrations/` | Canonical D1 schema history used by all catalog consumers | One ordered migration stream |

## Dependency rules

- Runtime adapters (`workers/`, `functions/`, Astro pages) may depend on `shared/` modules. Shared domain and source modules must not import from a Worker, Pages adapter, or Astro `src/` directory.
- `shared/catalog/domain.mjs` owns event facts and constraints, including geography. Search request contracts may reuse those rules, not own persistence invariants.
- Site presentation and HTTP responses live under `shared/site/`. Feed handlers use site configuration directly and do not import the catalog page router.
- Official-source fetching and JSON-LD extraction live under `shared/sources/`; Publisher and Discovery are peers that reuse the same bounded utility.
- `migrations/` is the schema source of truth. Every Worker binding that applies migrations points to this directory. Apply migrations once per environment before deploying code that depends on them.
- External Site, Pages, feeds, sitemap and MCP catalog reads use `publicCatalog(db)` (community projection and six read operations only). The public port does not construct or expose editorial methods, internal statistics, or draft preview; public adapters must not import the editorial repository directly. The Discord member list continues to call the public Site API. Publisher and Editor retain their authorized editorial port. This is a code-level capability boundary, not separate D1 binding permissions; the current publication view and runtime gates remain required.
- Capabilities are constructed by trusted adapters after identity checks. Never take capability claims from request bodies. The public Site Worker has no catalog write route.

## Deployment boundaries

The root `wrangler.jsonc` is the production Site Worker config. `workers/site/wrangler.example.jsonc` is a staging example with placeholder IDs. Publisher, Editor, Discovery, community ingress, MCP, and member-count are separate Worker deployments with independent bindings and enable flags, but catalog-facing services share one D1 schema. Schema changes therefore require a coordinated, backward-compatible rollout across those consumers.

Pages adapters under `functions/` are active on the existing canonical deployment. Keep the root Worker and Pages release flags aligned where relevant; do not create a second Pages project. The Pages member GET adapter uses the fixed Site Worker aggregate endpoint and no direct KV binding. `npm run check:pages-compat` checks the adapter bundle and local runtime; `npm run test:d1` exercises the Site Worker and Static Assets route path. Those local checks do not verify actual production catalog publication.

## Experimental graphics

The GPU renderer is a retained experiment and is not mounted on the homepage. The public page remains static HTML without a decorative WebGPU runtime. No React or Three.js. Rust owns GPU resource setup and bounded dispatch; WGSL computes particle positions and renders instanced quads. No per-frame readback.

```mermaid
flowchart LR
    A[Astro static HTML] --> B[Main thread: DOM and visibility]
    B -->|transfer canvas, resize, pause| C[Dedicated Worker]
    C --> D[Rust / WASM / wgpu]
    D --> E[WGSL compute and render]
```

Quality trade-offs:

- Availability: no JS, GPU, or network must block the static LP. The current page keeps static content when graphics cannot run.
- Performance: 30 FPS target, DPR max 1.5, canvas max 1920 px per dimension, max 1024 particles. Pause when hidden/offscreen; reduced motion uses a static fallback. GPU performance is not yet measured.
- Privacy: the renderer has no user identity or message data. Member count is handled separately by the scheduled Worker and KV snapshot.
- Compatibility: Worker WebGPU support varies; runtime capability checks and startup timeout are in place. Browser and real-device coverage remain unverified.
- Build: pinned Rust/wasm-pack toolchain and checked-in WASM artifacts are verified in CI.

The renderer waits for the first submitted GPU work to complete, registers uncaptured-error and device-loss callbacks, and reports transient surface misses separately. The canvas is recreated when stopping so reduced-motion and BFCache restoration do not reuse a transferred canvas. Persistent GPU failures retain static content. The animation is procedural GPU particle motion, not a physical simulation.
## Historical decision: indexed shared URL lookup (migration 0016)

Migration 0016 previously derived the candidate shared URL from the published revision identity and start-time suffix to use the existing canonical URL index. This historical view is superseded by migrations 0020 and 0021. Do not restore the 0015 or 0016 view: it would remove the occurrence grant and independent-source revocation checks. For recovery, keep public flags off, stop writers as appropriate, verify the exact binding and schema, and use a reviewed forward repair that retains the current fail-closed publication boundary. See [catalog ledger reconciliation](catalog-ledger-reconciliation.md). Local query results and row counts do not establish production latency or billing.

A local workerd/D1 experiment on 2026-12-14 used 100 and 1,000 synthetic approved and shared events, five warm repetitions, and eight search cases. The existing and indexed view returned identical rows and order in every case. At 1,000 rows, the deadline-sorted case read 1,007,276 rows with the old view and 8,112 with the indexed view; a deep page read 306,550 and 3,039 respectively. These are local `rows_read` values, not production billing or representative traffic. Timing was collected at different layers and cannot be compared as a production latency improvement. Independent staging verification is required.

D1 Free currently includes [5 million rows read and 100,000 rows written per day](https://developers.cloudflare.com/d1/platform/pricing/); the limit is account-wide and shared with other database activity. This local experiment alone cannot establish whether actual usage remains within quota.


## Current publication boundary (migrations 0020 and 0021)

`public_events` is the internally approved catalog; `community_events` is the external projection. Approval, a shared URL, and a discovery candidate are not publication permission. All public HTML, API, feed, sitemap, Discord member search, and MCP catalog reads use the community projection. The latest recorded action for the occurrence (maximum sequence) must itself be a valid grant or regrant identifying the exact occurrence, approved revision, and publication epoch. Never fall back to an earlier grant when the latest action is a revoke, invalid, or expired. Old URL rows never automatically generate grants. New revisions require separate grants. A revoke, unpublish, or invalid/expired independent-source policy removes visibility; earlier cached responses cannot be recalled.

Independently obtained official facts may use an explicitly reviewed, active, manual-only source policy and exact revision proof; this path cannot reuse Discord-derived data or authorize automated source fetch. The policy inventory starts empty. Do not infer source permission or seed grants on startup. Verify the current schema and all consumer routes before enabling public flags. See [Editor](editor.md) and [deployment](deployment.md).

## Decision: bounded retry advice for community ingress

The authenticated community ingress returns `Retry-After: 60` on a rate-limit denial as a conservative retry delay, not as an observed reset time or promise of success. Cloudflare's [rate-limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) supports 10- or 60-second windows, uses approximate per-location counters, and does not provide an exact reset timestamp. Concurrent traffic may still trigger another 429 after the wait. Authentication failures and an unavailable limiter do not receive this advice. Clients must cap retry attempts, revalidate the Discord message before resending, and handle queue overflow and process restarts; this header does not make delivery durable. Production activation remains subject to consent and separate approval.
