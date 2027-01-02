# Outcome measurement

Issue #12 is the source of truth for growth and product outcomes. This runbook
keeps search discovery, site behavior, community activity, event participation,
operator effort, and performance as separate measures.

## Measurement principles

- A search impression is not a visit. A page view is not a useful discovery.
- A Discord invite click is not a server join. A join is not event attendance.
- Do not attribute individual Discord members to web sessions or search queries.
- Do not infer application or attendance outcomes from outbound-link clicks.
- Do not add new user-level tracking to fill gaps. Use aggregate platform reports
  and optional anonymous totals only.
- Set targets after a dated baseline. Do not claim improvement from a single
  before/after observation or a synthetic fixture.

## Optional outbound source attribution

The event-detail page's direct **official site** link can append the constant
`utm_source=techsaba` on navigation. This is destination-side attribution,
not a new click collector; the existing `official_event_click` metric, gated
by the operator settings acknowledgement, is unchanged. The organizer may
ignore or remove the parameter, and we do not obtain their analytics,
registrations, or attendance from it.

- Default is disabled: `OFFICIAL_NAVIGATION_UTM_URLS` is unset or `[]`. For an
  individual reviewed source, confirm the organizer's linking/attribution
  conditions permit query tagging, and that the exact public official URL
  works normally with the additional parameter. Record that evidence before
  configuring the JSON array of exact URLs on the Site Worker. An example
  for **synthetic tests only** is
  `["https://events.example.net/conference","https://events.example.net/conference?id=123"]`.
  Never copy production signed/private URLs or personal data into the variable.
  Publication permission or a discovery allowlist alone does not prove this
  additional URL use is permitted.
- No wildcard, query rewrite or domain-wide approval. URL changes require
  fresh review and configuration; remove entries to revoke attribution. The
  policy is bounded to 100 entries / 32,768 characters and malformed policy
  leaves links untouched.
- Existing campaign/referral parameters and unknown, repeated or empty query
  segments stay untouched, as do private, credential-bearing, signed or malformed
  URLs. Encoded private path segments, ambiguous delimiters and matrix path
  parameters are also excluded.
  Only simple reviewed public keys (`id`, `event_id`, `event`, `lang`,
  `locale`, `page`, `date`) with simple values and plain anchors are
  eligible; existing bytes are preserved. Do not approve even these keys
  if their values are sensitive or have special semantics at the destination.
- Only the official event CTA on the public detail page is transformed.
  Catalog storage, source verification, grants, API/MCP responses, feeds,
  structured data, student-support application links, and Discord messages
  retain their original URLs. A member Bot's existing internal detail-page
  link remains direct; we do not rewrite Discord member posts.
- There is no new redirect, request, cookie, fingerprint, or D1 write.
  Existing `rel="noopener noreferrer"` stays in place. Attribution is a
  static source name, not an individual ID. Roll back by unsetting the
  variable; normal links continue to work.

This is a separate minimal attribution capability, not completion of issue
#192's aggregate Web/Discord measurement and rollout gates.

## Metric definitions and sources

| Question | Measure | Source and limit |
| --- | --- | --- |
| Is the site appearing in search? | Impressions, clicks, CTR, indexed canonical URLs, and query groups by intent | Search Console for a verified production property. Record date range and property. Search clicks do not prove participation. |
| Are people using the site? | Aggregate page views and visits by route | Cloudflare Web Analytics when configured. Treat as site activity, not unique people across services. |
| Do visitors use the community link? | `discord_invite_click` count, grouped by source page | GA4 only after the deployment privacy gate is complete. This is a click count, not a join count. The current custom event omits the invite code and full destination URL. |
| Do visitors use the measured official event CTA? | `official_event_click` count, grouped by source page and destination hostname | GA4 only after the same privacy gate. This records a click operation on the public detail-page CTA, not arrival, registration or attendance; the full destination URL is not part of the custom event. |
| Is community size changing? | Dated total member snapshots and absolute change | Discord/operator snapshot. It is not attributable to the site and does not identify individual joins. |
| Do people attend events? | Optional count of self-reported attendance in a defined period | Aggregate voluntary report only. Keep it separate from official registration clicks and do not collect names for this metric. |
| Is event discovery useful? | Task completion, exact-source correctness, constraint coverage, and unknown-value errors | Fixed evaluation tasks and official-source fixtures; record the fixture date and conditions. Link product experiments to #62 and Skills/MCP comparisons to #73. |
| Is operation getting easier? | Median operator minutes per reviewed item, correction rate, duplicate rate, and overdue review count | A small aggregate operator log. Do not include member names or Discord message text. |
| Is the experience fast? | LCP, INP, and CLS at field p75; separately record lab results | CrUX or another documented field source for real-user values; Lighthouse for repeatable lab checks. Record device, location, cache, build SHA, and whether GPU was enabled. |

### Existing Web measurement coverage

These custom click events use the source page's origin and pathname (no query
or fragment) and destination hostname. On event pages only the public detail
CTA labelled 「公式サイトで詳細を確認」 is marked for `official_event_click`;
home/list links, the separate source citation and student-support links are
not part of this metric. A browser click listener records operations that
reach it, including keyboard activation when it emits a click event. JavaScript
disabled, context-menu navigation, middle-click operations that emit only
`auxclick`, blocking or delivery failures can leave gaps. A click does not
guarantee navigation and is not a deduplicated human or attendee. The
Discord invitation count is separate. Discord-origin issued links are not yet
a separately measured attribution channel; the existing direct link and
optional organizer-side UTM do not measure it.

## Reporting cadence

1. Each month, record the date range, canonical property, deployment SHA, and
   which sources were actually available.
2. Review Search Console query groups, impressions, clicks, CTR, and index state.
   Keep brand and non-brand intent separate when counts permit.
3. Review aggregate route activity, community-invite clicks and official-event
   link clicks if the relevant analytics are enabled. Mark disabled or unavailable sources as missing; do not fill
   gaps with estimates.
4. Record one dated Discord member snapshot separately from web activity.
5. Summarize optional attendance reports and operator effort only when the
   collection method and denominator are stated.
6. Review field CWV only over its source's published window. Use the same
   repeatable lab profile when comparing Lighthouse runs.
7. Choose continue, change, or stop actions. Set numeric goals only after at
   least one complete baseline period and note the reason for each goal.

## Safe rollout and current limits

Analytics IDs default to empty. GA4 also requires an explicit privacy
acknowledgement after reviewing automatic collection and verifying requests;
see [deployment.md](deployment.md). This flag records an operator settings check,
not visitor consent and not proof that the provider settings are enforced. The
public notice at `/about/` describes the optional custom click events and the
separate, default-off organizer-side source parameter. Do not enable analytics
on preview or staging for this measurement plan. Do not change production
flags or account settings as part of a report.

A read-only check on 2026-12-27 found `https://techsaba.pages.dev/` as the indexable Pages canonical. The Cloudflare Worker subdomain later changed to `tsaba.workers.dev`; the connected Search Console property still names the former `event-community-lp.nitr0yukkuri.workers.dev` host, which no longer routes. The current root Worker is `https://event-community-lp.tsaba.workers.dev/`, with `PUBLIC_INDEXABLE=false` and an empty sitemap; its build-time `PUBLIC_SITE_URL` points to Pages. Reports from the old Worker property are not a baseline for the Pages site. The Pages host is not listed in the connected Search Console account, so canonical-site search performance, conversions, attendance and field CWV remain unmeasured.

## Monthly readout template

- Period and timezone:
- Production URL / Search Console property:
- Deployment SHA:
- Available sources:
- Search: impressions / clicks / CTR / indexed URLs / query groups:
- Site activity: route views / visits:
- Community: invite clicks / dated member snapshot:
- Event interest: official event-page clicks by source page and destination hostname:
- Participation: optional reports / denominator / collection method:
- Discovery quality: tasks / exact-source accuracy / constraint coverage /
  unsupported or incorrect claims:
- Operations: items reviewed / median minutes / corrections / duplicates /
  overdue reviews:
- Performance: field p75 by metric / lab profile and results:
- Missing data and known bias:
- Decision and next review date:

Do not publish private analytics exports or raw user queries in the repository.

## Existing voluntary Discord feedback (offline research only)

Keep the feedback channel and ordinary conversation unchanged. Existing URL-sharing
consent is **not** permission to analyze ordinary members' posts, even if a Bot
can receive them. Do not read history, enable an intent, add a listener, persist
message text, send it to a model, or turn reactions/forms into a participation
requirement. Current code does none of these for outcome reporting.

If participants explicitly opt into outcome aggregation and are told the
purpose, channel/occurrence scope, retention, audience, and withdrawal path,
the operator may review voluntary reports in that agreed scope. One-time opt-in
must be specific to this purpose, voluntary and revocable; announcements,
membership or a public-posting grant alone are insufficient. Preserve a
meaningful non-participating option without requiring a new form or reaction.
Start with an authorized aggregate supplied by the operator; avoid new ingestion
or runtime storage. No historical backfill. Do not expose private reports or
small groups from which people can be inferred.

Use a single verified event occurrence (and a verified support program for
program-specific claims); abstain on missing or conflicting context, third-party
stories, quotes, negation, hypotheticals and ambiguous wording. Count intention,
application, attendance, support awarded and support received as different
self-reported metrics. A named community-discovery claim can be counted
separately; it is not organizer verification or causal proof. Attendance is
ineligible before the event starts. Never interpret an award notification as
money received. The evidence is a **report count**, not a unique people count,
verified signup, verified attendance, amount of support, or conversion rate.

The pure synthetic-only helper in `scripts/outcome-report-eval.mjs` has no runtime
caller and cannot establish consent, event identity, or support-program identity.
Support-award/receipt labels additionally require an independently verified program. The fixed synthetic regression suite
in `tests/outcome-report-eval.test.mjs` has 41 invented examples: 12 correct
positive classifications, 22 rejected negatives, 7 abstained positives, 0 wrong
positive labels and 0 false positives (precision 12/12, recall 12/19). These
small designed fixtures are neither real-chat accuracy nor evidence of
production readiness. Free-form reports intentionally require review.

If aggregation later becomes authorized, replace a reviewed aggregate bucket
(e.g. JST week, occurrence, metric, source) rather than appending deliveries;
replays do not increment it. Corrections replace counts, withdrawals remove or
recalculate the affected bucket. If the source cannot support correction,
withdraw the entire affected bucket rather than reconstructing member history.
No message IDs, user IDs, raw text, permanent pseudonyms or external-model calls.
Multiple posts by one person can still duplicate outcomes, so never label them
people. Report unknown denominator and missing consent coverage, not zero.
Keep private and do not publish low-volume or individually revealing cells.
No production change until separate permission, purpose limitation, retention,
revocation and independent review are verified.
