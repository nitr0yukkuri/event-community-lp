# Community-driven discovery (non-Discord foundation)

## Boundaries
PR #40 adds an internal candidate store and bounded single-job processor, not a Gateway or public ingestion endpoint. No Discord Bot implementation or configuration is changed. Future authorized adapter calls discovery(db,{policy,enabled:true}).enqueue(officialUrl). The adapter must first meet #42/#43 and avoid sending message content or author information. Trusted editorial promotion is available as discovery.promote(id,version,reviewedInput,reviewerContext): atomically creates a REVIEW revision, never publishes. Caller authentication/authorization and UI are still missing. Existing manual workflow remains available.

## Data flow
Candidate URL → exact approved origin/path policy → deduplicated D1 candidate → leased job → bounded official JSON-LD extraction → rule classification suggestions + provenance → REVIEW. Existing event revision model is independent. Only approved revisions appear in public_events. The job service has no public HTTP route or deployed credentials. A separate disabled-by-default Cron Worker now runs at most one leased job per 10 minutes when configured; its HTTP handler always returns 404. Lease CAS prevents obsolete workers from committing after expiry/reclaim. Retry limit 3, expiry 7 days, bounded purge 100 per invocation. Durable recovery requires scheduler, resource limits, operator review and real D1 validation. The candidate store caps retained rows at 1000; a single global active lease limits concurrency. No per-host limiter or authorized ingress exists yet; do not wire to untrusted traffic.

## Catalog
Approved revisions may include tags, audiences, free/paid/unknown, networking, public access, travel/lodging/ticket support, vocational eligibility and source_checked_at. Older data defaults to unknown/empty. Source checks and publication date are shown separately. Event schema requires explicitly public access. Current Discord commands do not accept these new fields; future adapter or trusted editorial workflow must supply them. Identity strips common tracking parameters and fragments for new records only; existing identities need a migration/deduplication review.

Search forms work without JS. /conferences/, /meetups/, /events/online/ join existing category routes. Homepage previews via /api/events/summary, with static links as fallback. Category indexing is off unless the exact canonical path is in CATALOG_INDEX_CATEGORIES and at least 3 upcoming records exist; operator must review independent editorial value before enabling. Sitemap uses the same gate. Query variants remain noindex, tracking parameters ignored. No real event records are seeded.

## Remaining
Full per-field extraction/adapters, human candidate promotion, host quotas and scheduler/queue, migration test in actual workerd/D1, authority isolation, rich structured financial support fields, search performance and stable cursor pagination, production crawler verification, real invite, data and deployment. AI is not included. See #41–#62.

## Deployment notes
Apply migration 0003 before enabling the discovery worker; it uses the same catalog D1 migration directory and must use staging D1 first. Copy the example config locally, replace the placeholder database ID and review SOURCE_RULES. Dry-run compilation is added to CI. No HTTP ingestion API is exposed. Promotion is a library operation, not a public endpoint; existing approve remains mandatory. Older manual event rows have unknown access/structured tags; they do not emit Event JSON-LD until explicitly confirmed. The bot implementation is intentionally untouched.

## Local integration test
`npm run test:d1` uses Wrangler local migrations and getPlatformProxy against a disposable workerd D1 binding. It validates candidate→review→promotion→approval→public HTML/search/sitemap→unpublish. This is not a deployed Pages route test, Discord integration or production database test. No real event data or remote credentials are used.

## Review hardening
Migration 0004 fails closed: legacy publications without explicit listing_permission=yes are hidden. Every new approval requires a trusted reviewer to confirm the complete current snapshot (15 minute receipt, same actor) using catalog.confirmReview; the existing Discord commands cannot do this yet and must not be enabled for approval. The adapter must authorize the reviewer; the library is not a public authentication endpoint. Candidate promotion saves a restricted source snapshot and operation receipt. Source snapshots/receipts require retention review before production. Partial edits preserve omitted fields; explicit new confirmation is required for reapproval. Emergency unpublish is an internal port.

### Candidate lifecycle and classification
Explicit refresh after cooldown reuses a terminal URL candidate without silently replacing a pending review. Typed fetch failures distinguish 429/404/403/5xx; retry-after is capped at 24 hours. The disabled worker still purges expired candidate/review data. Rule suggestions use name and description, record matching field/rule, and do not establish eligibility or automatically publish. Multiple extracted events still require separate source/event modeling; no claim of full source-specific adapters or classification accuracy.
