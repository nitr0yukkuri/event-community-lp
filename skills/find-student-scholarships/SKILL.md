---
name: find-student-scholarships
description: 学生向け技術イベントのスカラシップ、交通費・宿泊費・参加費支援、専門学校生の応募資格、応募期限を調べるときに使用する。
metadata:
  version: "1.2.0"
---
# find-student-scholarships

Read [search contract](references/search-contract.md) before searching. Use Japanese unless requested otherwise.

## Procedure
Use search_scholarships; for travel support set travelSupport=true, for lodging support set lodgingSupport=true, for confirmed vocational-school scholarship eligibility set vocationalEligible=true. If requested, use support=deadline_future but verify actual application availability on the official support page. Inspect matching_scholarship_ids and the corresponding scholarship_programs entries. Never join one program's benefits to another program's eligibility; cite each program URL. An empty matching list may indicate a legacy aggregate deadline, not a matched individual offer. Compare eligibility, each type of support, caps, upfront payment, reimbursement, obligations and deadlines. Amounts and attendance eligibility are not structured in v1; mark unverified values and do not guess.

## Verification
Keep essential constraints unchanged. Cite official sources; distinguish verified and unknown. If an installed tool or site is unavailable, follow the fallback in the reference. Do not present the catalog as exhaustive or promote a community irrespective of relevance.
