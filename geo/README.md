# AI search visibility experiments
Use the 30 non-branded questions in questions.json in independent fresh conversations under comparable conditions. No automated mass querying, no personal chat exports and no fabricated citations.

JSONL record: questionId, experimentId, engine, model, region, language, searchEnabled (boolean), measuredAt (ISO timestamp), trial (positive integer), mentioned, recommended, cited (booleans), citationUrls (array of actual cited HTTPS URLs, including third-party sources if desired), accuracy (correct / incorrect / unknown / not_applicable). cited means at least one actual citation matches the exact canonical origin. Check that URLs genuinely appeared in the answer; the script cannot verify that fact. Compare factual claims against official sources, not mere presence of a citation. Keep repeated trials consistent; each question contributes equally to mention/recommendation/citation rates. Accuracy is measured across assessed trials only. Report sample size, question coverage and cohorts separately. Do not compare incomplete cohorts as if equivalent.

Usage: npm run geo:report -- geo-results.local.jsonl https://your-domain.example/

No real results are included. Run after public launch and indexing. Capture baseline before changes and repeat comparable trials after changes. Use Search Console and Bing Webmaster Tools AI Performance when ownership is verified and features are available. Citation, referral, invitation clicks and actual joins are separate outcomes.

Operator-only diagnostic: npm run geo:probe -- https://your-domain.example/ . This checks public HTTP, canonical, robots/sitemap and HTML; it cannot verify actual crawler access, index inclusion, WAF treatment or citation. Verify real bot requests in Cloudflare logs and vendor webmaster tools. Never allow access by user-agent alone.

The operator probe checks every required static sitemap URL, conservative no-disallow policy, canonical and noindex attributes independent of order, plus up to 20 sitemap dynamic pages. It reports sample coverage; does not establish actual crawler behavior or validate all XML/robots dialects. Record deployment commit, question-set digest, date range, planned trial count, client/version and coverage for each experiment in a separate manifest; never compare incomplete cohorts as equivalent.
