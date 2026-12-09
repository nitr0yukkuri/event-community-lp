# Community-driven discovery (non-Discord foundation)

## Boundaries
PR #40 adds an internal candidate store and bounded single-job processor, not a Gateway or public ingestion endpoint. No Discord Bot implementation or configuration is changed. Future authorized adapter calls discovery(db,{policy,enabled:true}).enqueue(officialUrl). The adapter must first meet #42/#43 and avoid sending message content or author information. No automatic import into events, approval or publication. The operator must review candidates and use the existing manual catalog workflow until a dedicated promotion/use-case is built.

## Data flow
Candidate URL → exact approved origin/path policy → deduplicated D1 candidate → leased job → bounded official JSON-LD extraction → rule classification suggestions + provenance → REVIEW. Existing event revision model is independent. Only approved revisions appear in public_events. The job service has no public HTTP route, scheduled invocation or deployed credentials. Lease CAS prevents obsolete workers from committing after expiry/reclaim. Retry limit 3, expiry 7 days, bounded purge 100 per invocation. Durable recovery requires scheduler, resource limits, operator review and real D1 validation. No per-host limiter yet; do not wire to untrusted traffic.

## Catalog
Approved revisions may include tags, audiences, free/paid/unknown, networking, public access, travel/lodging/ticket support, vocational eligibility and source_checked_at. Older data defaults to unknown/empty. Source checks and publication date are shown separately. Event schema requires explicitly public access. Current Discord commands do not accept these new fields; future adapter or trusted editorial workflow must supply them. Identity strips common tracking parameters and fragments for new records only; existing identities need a migration/deduplication review.

Search forms work without JS. /conferences/, /meetups/, /events/online/ join existing category routes. Homepage previews via /api/events/summary, with static links as fallback. Category indexing is off unless the exact canonical path is in CATALOG_INDEX_CATEGORIES and at least 3 upcoming records exist; operator must review independent editorial value before enabling. Sitemap uses the same gate. Query variants remain noindex, tracking parameters ignored. No real event records are seeded.

## Remaining
Full per-field extraction/adapters, human candidate promotion, host quotas and scheduler/queue, migration test in actual workerd/D1, authority isolation, rich structured financial support fields, search performance and stable cursor pagination, production crawler verification, real invite, data and deployment. AI is not included. See #41–#62.
