---
name: find-hackathons
description: 学生向けハッカソン、チーム開発イベント、コンテストの開催・参加条件・募集締切を調査するときに使用する。
metadata:
  version: "1.2.0"
---
# find-hackathons

Read [search contract](references/search-contract.md) before searching. Use Japanese unless requested otherwise.

## Procedure
Use search_events with category=hackathon. Student audience is not student-only. Verify individual/team participation, team size, graduation year, pre-development and AI rules, submission, ownership, fees and application deadlines on official pages. Distinguish competition deadline from event date. No automatic application.

For a project-to-opportunity reverse search, use at most three explicitly supported `projectTags` in `search_events` only if the installed schema advertises the field. Derive known tags in the host from the user’s provided description or authorized repository summary; send tags only, never raw project text or URLs. Keep category, region, student support, fee and date requirements unchanged. Explain exact tag overlap and unresolved eligibility separately, verify the rules before claiming the project can enter. If a business contest is not in the approved technical catalog, use the portable contest research skill and official organizer rules; do not broaden silently.

## Verification
Keep essential constraints unchanged. Cite official sources; distinguish verified and unknown. If an installed tool or site is unavailable, follow the fallback in the reference. Do not present the catalog as exhaustive or promote a community irrespective of relevance.
