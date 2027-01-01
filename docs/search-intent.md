# ADR: Japanese natural-language search (experimental)
Related #63–67. Rule-only, versioned SearchIntent v4 (ready/clarify, args, reasons) uses the same strict filter contract as MCP. Recognizes a limited vocabulary and JST today/tomorrow/this week/next week, this/next month, and this/next weekend event start dates. Negation, OR, student-only, CfP, social fee, support amounts, complex dates and unconsumed words cause clarification rather than silently relaxing conditions. All results require explicit JP country. No server-side LLM, model training, external prompt sending or generated event facts. POST previews interpreted conditions, then user explicitly follows normal search; no raw question in query URL. Dynamic response noindex/no-store, bounded body and same-origin POST. Users can edit normal form; no client asynchronous request. This is not a general Japanese parser or statistically validated model. Synthetic cases are regression tests; independent 1000-case corpus, model comparisons/quantization, load and cost experiments remain outstanding. Do not train or deploy a model before evaluation shows benefit.

Search validation is transport-independent. Physical region + online is rejected; Kubernetes has an exact tag, old cloud-only entries require editorial re-tagging. Scholarship programs are bounded entities within immutable revisions, each with stable local ID and official URL. Combined benefit/eligibility/deadline queries require one matching program; legacy aggregate-only records do not match targeted benefit/eligibility filters. Existing revisions are not rewritten. No automatic inference of eligibility. Program-level source attestation is required on approval; per-field program evidence and authoring UI remain future work.

Relative month and weekend periods are event start dates in Japan time; the end date is exclusive. A phrase combining a relative date with application, deadline or recruitment wording requires clarification instead of assuming that the event date is the deadline. Existing review and normal search contracts are unchanged.

`lodgingSupport=true` selects only a confirmed individual scholarship program with lodging support. Combined travel, lodging, eligibility and deadline filters must match the same program; unknown and legacy aggregate-only claims do not count. No support amount is inferred.

Natural-language requests for travel or lodging support require explicit student-support context; otherwise the preview asks the user to clarify rather than silently limiting a general request. The normal search controls and preview also label these filters as student support. This does not provide a general-attendee support filter.

新しい任意の条件補完実験は [search-completion.md](search-completion.md) を参照。既存フィラー判定の実測値とは別の経路であり、実モデルの新規精度は未計測。

## Optional LLM assistance: leftover-fragment judge (disabled by default)

The rules extract every search condition. Often the only thing blocking a ready result is a short filler phrase, for example "あたりって" from "広島あたりでRustの勉強会ってある？". `interpretWithLlm` (`shared/search/llm-intent.mjs`) asks a Workers AI model one question about that fragment: is it only a filler phrase, or could it be a search condition? The model never proposes, changes or removes a condition and never sees the rest of the input; a `filler` verdict only lets the rule-extracted conditions proceed to the same user confirmation step, and the page says which words the AI judged.

What is sent: only the leftover fragment (at most 20 characters, no Latin letters or digits, because those are probably technology names or numbers and always count as conditions). It is sent only when the rules found at least one condition and the fragment is the single reason for clarification. Negation, OR, amounts, dates, eligibility and conflict guards, and texts touching support or eligibility, never reach the model. The prompt says "when unsure, condition". An unusable answer (extra keys, unknown verdict, error, 4 second timeout, rate limit) keeps the rule result.

Active only when `NATURAL_SEARCH_ENABLED`, `LLM_INTENT_ENABLED=true`, the `AI` binding and the `LLM_RATE_LIMIT` binding are all present (see `workers/site/wrangler.example.jsonc`; the production `wrangler.jsonc` is unchanged). The default model is `@cf/meta/llama-3.3-70b-instruct-fp8-fast`; override with `LLM_INTENT_MODEL`. A durable daily cap is not implemented; the rate-limit binding is per-location and approximate.

### Why this design

The first design let the model propose filters. Measured on real Workers AI (validation split) it was adopted 0 times with three models: in JSON-schema mode they filled keys regardless of the input (`region: kansai` for 広島, `fee: free` nobody asked for) and copied example lists from the prompt. Constraining the model to a single judgement about a fragment removes that failure class: it cannot invent a condition because it cannot output one.

### Measurements (2026-12-14, real Workers AI via a temporary `wrangler dev --remote` proxy)

Latency is client-side wall time including the local hop and the rule pass, not in-Worker time. Cost was not recorded (see the Cloudflare dashboard). Test and challenge splits were not used for tuning.

Validation split, 150 queries (the prompt was written before this run and not adjusted after it; earlier design iterations did see this split):

| path | exact | falseReady | overAbstain | p95 latency |
| --- | --- | --- | --- | --- |
| rules only | 120 | 0 | 30 | microseconds |
| rules + fragment judge (`llama-3.3-70b-instruct-fp8-fast`) | 149 | 0 | 1 | about 0.6 s over all rows |

The judge was called for 37 of 150 queries (29 released as filler, 7 kept as conditions, 1 unavailable). The 29 releases are all `val-colloquial` rows; the label caveat in the data card ("大阪あたり" proximity wording) applies.

Direct probe, `ml/datasets/leftover-probe-v0.1.json` (24 filler and 41 condition fragments written independently of the parser, 14 of which overlap prompt examples; the figures below use only the 51 held-out ones):

| model | held-out correct | condition judged as filler | unusable | p95 latency |
| --- | --- | --- | --- | --- |
| `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | 51 / 51 | 0 | 0 | about 1.3 s |
| `@cf/ibm-granite/granite-4.0-h-micro` | not adopted | 17 of 41 on the full set (夜, 平日, 託児, ...) | 2 | about 1.7 s |
| `@cf/google/gemma-4-26b-a4b-it` | not adopted | n/a | all 65 (output not usable in this request shape) | about 2.4 s |

"Condition judged as filler" is the costly error because it silently drops a user requirement; a smaller model must not be used without a zero-error probe result. The probe is a development set. It is small, synthetic and Japanese-only; do not read 51/51 as a general accuracy claim.

### Final run on test and challenge (2026-12-14, design frozen at the merge of #125)

One run per split, model `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, same measurement setup as above. No prompt or model change followed the results. Cost was not recorded.

| split | path | exact | falseReady | overAbstain |
| --- | --- | --- | --- | --- |
| test (150) | rules only | 60 | 0 | 90 |
| test (150) | rules + fragment judge | 91 | 0 | 59 |
| challenge (40) | rules only | 30 | 0 | 10 |
| challenge (40) | rules + fragment judge | 30 | 1 | 8 |

- Test: the judge released 31 queries and the remaining 59 over-abstentions are outside its scope (`test-benefit-combination` 30 and `test-relative` 29 need rule support, not a filler judgement). p95 latency about 1.0 s over all rows.
- Challenge: no net gain and one dangerous error. "東京は避けたい、PHPの勉強会" left the fragment "は避けたい", the model called it filler, and the result became a Tokyo search, inverting the user's intent. The judge was therefore not safe enough as released; it stays disabled by default.
- Follow-up: fragments that express avoidance, exclusion or negation (避け, 嫌, 抜き, 除, 以外, 不要, ...) are now rejected deterministically before any model call (`NEGATION` in `llm-intent.mjs`). This rule was added after seeing the challenge result, so the challenge split is no longer an independent measure for this path; its figures above are the pre-fix numbers. The test split is unaffected by this change and still has falseReady 0. A fresh independent set is needed before enabling the path.

### 多軸検索導線（コミュニティのロール対応）

NATURAL_SEARCH_ENABLED=true のとき、未絞り込みの公開イベント一覧の先頭に自然文入力を配置します。絞り込み後は結果と条件を先に表示し、再検索フォームを結果下へ置きます。ホームからは通常の公開イベント一覧へ進むため、機能OFFでもリンク切れせず、検索条件の手動指定へフォールバックします。LLMが有効・利用可能な場合だけ補助AIを案内し、既定OFFやバインド不足時はルール検索であることを明記します。

自然文「関西でインフラの勉強会」→ country=JP&category=meetup&region=kansai&topic=infrastructure の確認画面 → 既存の /events/。推測によるイベント情報生成・条件の自動緩和は行いません。既存の任意LLMは短いfiller判断だけで、今回新しいAIモデルや外部APIは追加しません。国内地域のグループ・技術領域を共有契約で拡張（地域を厳密な都道府県集合に、インフラを確認済み技術タグのORにする）。海外は通常Web/Discordの明示フィルターだけで扱い、自然文/MCPは日本国内限定を維持します。地域・都道府県の照合はすべて国コードJP確認済みの現地/ハイブリッドに統一し、国不明は全件一覧に留めます。通常フォームでは対象国・都道府県を編集可能にし、矛盾時はHTTP 400を維持しつつ検索条件を復元して修正を促します。
