# ADR: Japanese natural-language search (experimental)
Related #63–67. Rule-only, versioned SearchIntent v4 (ready/clarify, args, reasons) uses the same strict filter contract as MCP. Recognizes a limited vocabulary and JST today/tomorrow/this week/next week, this/next month, and this/next weekend event start dates. Negation, OR, student-only, CfP, social fee, support amounts, complex dates and unconsumed words cause clarification rather than silently relaxing conditions. All results require explicit JP country. No server-side LLM, model training, external prompt sending or generated event facts. POST previews interpreted conditions, then user explicitly follows normal search; no raw question in query URL. Dynamic response noindex/no-store, bounded body and same-origin POST. Users can edit normal form; no client asynchronous request. This is not a general Japanese parser or statistically validated model. Synthetic cases are regression tests; independent 1000-case corpus, model comparisons/quantization, load and cost experiments remain outstanding. Do not train or deploy a model before evaluation shows benefit.

Search validation is transport-independent. Physical region + online is rejected; Kubernetes has an exact tag, old cloud-only entries require editorial re-tagging. Scholarship programs are bounded entities within immutable revisions, each with stable local ID and official URL. Combined benefit/eligibility/deadline queries require one matching program; legacy aggregate-only records do not match targeted benefit/eligibility filters. Existing revisions are not rewritten. No automatic inference of eligibility. Program-level source attestation is required on approval; per-field program evidence and authoring UI remain future work.

Relative month and weekend periods are event start dates in Japan time; the end date is exclusive. A phrase combining a relative date with application, deadline or recruitment wording requires clarification instead of assuming that the event date is the deadline. Existing review and normal search contracts are unchanged.

`lodgingSupport=true` selects only a confirmed individual scholarship program with lodging support. Combined travel, lodging, eligibility and deadline filters must match the same program; unknown and legacy aggregate-only claims do not count. No support amount is inferred.

Natural-language requests for travel or lodging support require explicit student-support context; otherwise the preview asks the user to clarify rather than silently limiting a general request. The normal search controls and preview also label these filters as student support. This does not provide a general-attendee support filter.

## Optional LLM assistance (disabled by default)

`interpretWithLlm` (`shared/search/llm-intent.mjs`) keeps the rule parser first. Only when the rules leave an unresolved remainder, and nothing else (no negation, OR, amount, date or eligibility guard fired), a Workers AI model may propose values for `category`, `region`, `prefecture`, `format`, `tag`, `audience`, `fee` and `networking`. It cannot set dates, free-text, support, lodging, travel or eligibility filters, and texts mentioning support, eligibility or money are never sent. It never writes SQL, URLs or event facts.

Every value must belong to the shared search contract enumerations, prefecture and region must be literally present in the input, a result that adds nothing or conflicts with the rule result is rejected, and `validateSearch` runs again. Output that fails these checks, a model error, a 4 second timeout or a rate-limit rejection falls back to the rule result. The user still confirms the displayed conditions before any search; the page states when the AI produced them and that the input text is sent to Cloudflare Workers AI.

It is active only when `NATURAL_SEARCH_ENABLED`, `LLM_INTENT_ENABLED=true`, the `AI` binding and the `LLM_RATE_LIMIT` binding are all present (see `workers/site/wrangler.example.jsonc`; the production `wrangler.jsonc` is unchanged). Unit tests use a mocked model; no real model, accuracy, latency (README target: p95 3 s) or cost has been measured. Before enabling, run the evaluation set in `ml/` against this path, review the privacy notice, and set Workers AI usage alerts. A durable daily cap is not implemented; the rate-limit binding is per-location and approximate.

### Measured on real Workers AI (2026-12-14, validation split, 150 queries)

Run through a temporary `wrangler dev --remote` proxy, so latency is client-side wall time including the local hop and the rule pass, not in-Worker time. Rule baseline: exact 120/150, falseReady 0, overAbstain 30 (all 30 in `val-colloquial`: "広島あたりでRustの勉強会ってある？" style queries, where the rules already extract the correct conditions and only the filler words "あたり" / "ってある？" remain unresolved).

| model | LLM result adopted | exact | falseReady | overAbstain | p95 latency (all rows) |
| --- | --- | --- | --- | --- | --- |
| `@cf/ibm-granite/granite-4.0-h-micro` | 0 / 37 eligible | 120 | 0 | 30 | about 1.8 s |
| `@cf/zai-org/glm-4.7-flash` | 0 / 37 (35 timed out at 4 s) | 120 | 0 | 30 | about 4.0 s |
| `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | 0 / 37 | 120 | 0 | 30 | about 1.5-1.9 s |

Conclusion: no accuracy gain. The safeguards held (falseReady stayed 0, invented filters were rejected) but the models did not help. In JSON-schema mode they fill keys regardless of the input (`region: kansai` for 広島, `fee: free` nobody asked for), and with an example list in the prompt they copy the list into `unsupported`. The 30 over-abstentions are filler phrases that a rule change would cover without any model call; note that the data card flags the "大阪あたり" labels as ambiguous, so confirm the intended meaning before changing rules. Cost was not recorded; usage is visible in the Cloudflare dashboard. The test and challenge splits were not run.

Bugs found by this run and fixed: newer models answer in OpenAI chat-completion shape (`choices[0].message.content`), the previous default model `@cf/meta/llama-3.1-8b-instruct` had been retired by Cloudflare, values the model adds now need a trace in the input, and `unsupported` must be present so that silence is not read as confirmation.
