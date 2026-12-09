# AI Search Visibility Benchmark

30 non-branded Japanese questions in questions.json. Run manually after the real site is public and indexed. Use new conversations under comparable conditions; record actual results and verification date. Do not add this site's brand to non-branded questions or publish fake mentions.

Each JSONL record: questionId, engine, measuredAt (ISO timestamp), searchEnabled (boolean), mentioned, recommended, cited (booleans), citationUrls (array of URLs actually citing this site; verify hostname manually). Record product/model/version/region where appropriate in separate non-personal notes. Use citationUrls only for verified citations to the production site; the script validates shape, not factual truth. Do not export user-identifying conversation history.

Usage: npm run geo:report -- geo-results.local.jsonl

No measurements exist yet. Compare only comparable cohorts; report sample sizes. Search impressions, click-throughs, invite link clicks, and actual joins are distinct. Do not infer causality from counts. Use Search Console and Bing Webmaster Tools when operator verifies ownership. Terms and availability vary by provider. Avoid automated mass querying.
