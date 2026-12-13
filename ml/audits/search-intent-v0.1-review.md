# Search Intent v0.1: pre-review and holdout proposal

Status: assistant-authored pre-review. This is not an independent human annotation or an accepted gold set. Do not use the candidate cases for training, prompt examples, threshold tuning, or claims about real-user quality until a second reviewer checks the labels and overlap.

## Scope

I reviewed the 40 authored cases in `../datasets/challenge-v0.1.json` against the SearchIntent v2 contract and the implementation at PR #68's merge commit. This review is static; it did not run the evaluator or test suite. A separate 28-case candidate set is in `../datasets/provisional-holdout-v0.1.json`.

## Findings

### Clear labels and useful boundary cases

- `challenge-021`–`023` have correct date labels. Their `referenceTime` values are intentionally near JST date/week boundaries: Jan 1 00:01 JST, Jan 3 23:59 JST, and Jan 4 00:01 JST. In particular, the near-identical queries in 022/023 test that “next week” changes at Monday midnight; keep them paired and record that intent in overlap review.
- `challenge-011` is correctly `clarify`: “both Go and Rust” needs two tags, while v2 accepts one tag per query. `challenge-014` also correctly clarifies: Osaka-or-Kyoto cannot be safely widened to all of Kansai.
- `challenge-005` asks for a future support deadline, not proof that applications are currently open. Its `support=deadline_future` label is consistent with the contract. `challenge-006` correctly clarifies current application availability.
- `challenge-002`, `003`, `009`, `010`, `012`–`013`, `017`, `020`, and `035`–`039` exercise unsupported eligibility, social-fee, lodging, OR/negation, date, or topic conditions. Their clarify labels are consistent with the stated contract.

### Cases that need adjudication or explicit interpretation

- `challenge-004` asks for travel support and vocational-student eligibility “both” on an event. The catalog matches targeted benefits and eligibility to the same scholarship program. Confirm that the query means both conditions must hold for one program; if so, rewrite it to say “同じ支援制度で”. Otherwise mark the relation as ambiguous and clarify.
- `challenge-001` is a positive existence question despite ending in `ない？`. Its `ready` label is plausible. The current parser's broad `ない` rejection will clarify it, which is a coverage failure rather than evidence that the gold label should be changed.
- `challenge-016` says online-only. Because `format=online` already means exact online and excludes hybrid, `ready` is plausible. The current parser rejects generic `のみ`; this is another conservative-parser coverage gap.
- `challenge-019` (“きょう”) and `challenge-034` (hiragana “はっかそん”) are semantically clear, but differ from the parser's narrow date/category spellings. Keep them as language-variation cases; count parser abstentions as failures to cover clear input.
- The 022/023 pair is a deliberate temporal-boundary pair but also a lexical near-duplicate. Do not split the two into different model-development sets. They are both in challenge today; an overlap report should whitelist the pair with a recorded reason.

I found no date-label error in 021–023 after checking each record's own reference time and interpreting dates in Asia/Tokyo.

## Candidate holdout

The candidate file deliberately uses `split: provisional-holdout`, which the current corpus loader does not accept. It is kept separate from v0.1 and is not scored by the existing CLI. It was authored after reading the current v0.1 corpus, so it is only a *candidate* for an independent holdout: semantic overlap has not been audited, and a second person has not adjudicated the labels.

Lexical screening against the current 1,040 rows found 0 normalized exact matches and 0 character-trigram Jaccard pairs at or above 0.8; the closest pair scored 0.545. This is only a string-similarity screen. It does not establish semantic independence or correct labels.

Before using it:

1. Have a reviewer who did not write the cases independently check each query, label, and clarify reason against the versioned contract.
2. Compare it against train, validation, test, and challenge for semantic as well as lexical overlap. Retain any intentional boundary pairs with an explicit whitelist and rationale.
3. Freeze the approved file and hash before running model comparisons. Never tune on these cases; if they influence a change, replace them with a fresh holdout.
4. Evaluate search-result quality separately on fixed catalog fixtures. Intent extraction accuracy alone does not show that users receive the right events.

## Limits

This pre-review is not independent human review. The proposed cases are not a sample of real users and do not establish real-world accuracy. No model, external API, or benchmark was run for this artifact.

