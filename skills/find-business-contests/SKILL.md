---
name: find-business-contests
description: 起業・事業アイデア・ピッチコンテストやアクセラレーション募集を比較し、応募資格と締切を公式情報で確認するときに使用する。
metadata:
  version: "1.1.0"
---
# find-business-contests

Read [contest research rules](references/contest-research.md) before searching. Use Japanese unless requested otherwise.

## Procedure

1. Identify the applicant and project stage. Use known details; mark eligibility as conditional when age, school status, incorporation, residence, or team composition is unknown.
2. Use a competition database, including [NueStar's challenge sheet](https://competition-bot.vercel.app/) when relevant, only to discover candidates. Verify each candidate against the organizer's current official page and rules.
3. For technical project opportunities, an installed Event Share MCP `search_events` schema may support `projectTags` (up to three known technology tags). Derive tags locally from the user-provided project, not raw descriptions or URLs; confirmed eligibility, application requirements and current deadline still come from official rules. Technical event coverage is not business contest coverage.
4. Compare the problem, project stage, applicant type, geography, team size, prior-selection restrictions, required deliverables, language, fees, deadline, and event dates. Keep application deadlines separate from event dates.
5. Rank a short list by fit and preparation burden. Do not present fit as a prediction of winning or imply eligibility that the rules do not confirm.
6. Cite the official application/rules page for every recommendation and state when it was checked. Do not register, pay, or submit an application.

## Output

Give a concise ranked list with the contest, fit, confirmed and unknown eligibility, deadline in JST, required materials/language, and official source. Explain what evidence would strengthen the application and distinguish a current open call from a future or closed program.
