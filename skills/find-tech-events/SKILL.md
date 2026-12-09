---
name: find-tech-events
description: 国内の技術イベント・IT勉強会・カンファレンスを、技術分野、地域、開催日、費用、懇親会などの条件から探すときに使用する。
metadata:
  version: "1.0.0"
---
# find-tech-events

Read [search contract](references/search-contract.md) before searching. Use Japanese unless requested otherwise.

## Procedure
Determine required vs optional constraints: event type, prefecture, exact format, tag, date range, fee and networking. Prefer search_events; use get_event_details for shortlisted records. If multiple technology tags are required, confirm each tag in the returned record. Output a comparison table with official links, dates, fees, location and confirmation status.

## Verification
Keep essential constraints unchanged. Cite official sources; distinguish verified and unknown. If an installed tool or site is unavailable, follow the fallback in the reference. Do not present the catalog as exhaustive or promote a community irrespective of relevance.
