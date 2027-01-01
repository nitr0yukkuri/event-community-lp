# Official-source evaluation (test only)

Checked 2027-01-01 JST. This is a small **source-derived fact evaluation**, deliberately separate from the 15 synthetic entries in `tests/fixtures/classification.json` and the synthetic classification report. It is not a representative benchmark, a publication approval or an event ingestion feed.

## Source scope and attribution

The independent fixture contains only minimal factual fields, official URLs, and independently written short classification inputs. It contains no scraped page text, attendee or speaker profiles, image, logo, Discord content or application-form information.

- [Kobe City announcement](https://www.city.kobe.lg.jp/a14333/901013066320.html): [Kobe City terms](https://www.city.kobe.lg.jp/documents/19135/20170630041802-1.pdf), which permit reuse including public transmission and editing, subject to attribution, disclosure of processing, third-party rights and exclusions.
- [Statistics Bureau course press release](https://www.stat.go.jp/info/guide/public/houdou/pdf/ho261110.pdf) and [three seminar dates](https://www.stat.go.jp/rikatsuyou/training/): [Statistics Bureau policy](https://www.stat.go.jp/info/riyou.html), PDL1.0 with source and editing attribution, subject to exclusions and third-party rights.
- [Digital Agency historical hackathon](https://www.digital.go.jp/policies/legal-practice/hackathon) and [education security showcase](https://www.digital.go.jp/policies/education/r8-education-security-attendees): [Digital Agency copyright policy](https://www.digital.go.jp/copyright-policy), PDL1.0. The [PDL1.0 terms](https://www.digital.go.jp/resources/open_data/public_data_license_v1.0) include separate conditions for third-party content.

Attribution for each case is the named official source, linked official URL, checked date and the note that Event Community prepared the factual test representation. The fixture does not grant rights to external application sites, logos or third-party material. These terms permit limited manual reuse of the organizer's own factual information; they do not establish permission for automated access, scraping, a broad domain allowlist or source policy registration. Any future public output using source material needs its own rights and attribution checks across Web, Discord, API and MCP. No production flag, allowlist, source policy or publication state is changed by these tests.

## How to read the cases

`facts` records what the source supports. Null dates/times/formats and unknown eligibility or support are intentional. Date-only values and approximate or alternative end dates remain separate from exact instants.

`expectedProposal` is the reproducible current rule-based classification output, **not ground truth**. The short input is an independently written fact summary, not a full official description. `manual` is an editorial outcome for this evaluation, not a verified live catalog result. The current taxonomy has no dedicated course, seminar or showcase category; unknown proposals are intentionally reviewed instead of claiming confident categories. A student target or general eligibility is not proof of eligibility for a scholarship.

The seven cases cover one multi-session student program with uncertain end time, one date-only online course, three repeated WEB seminar occurrences under the same official URL, one completed historic hackathon and one municipality-targeted security event. The municipality-targeted case is not a recommendation for students, and the business-person seminars do not prove student eligibility (or ineligibility).

## Run and interpretation

```sh
node --test tests/official-source-evaluation.test.mjs
```

The checks run entirely offline against actual classifier/domain/repository functions. The repository test applies existing migrations to in-memory SQLite and uses the source's explicit WEB seminar format and an explicitly test-only category for identity checks. It confirms neither the ordinary public nor community projection returns any row, duplicate same occurrences fail, and distinct occurrence times are retained. No exact historical start clock is known; the test of completed status uses a separately labelled synthetic record. These are regression assertions, not claims that the sources have been ingested or that the search system can yet model every source faithfully.

Next evaluation should independently label representative event cases, report exact category match, tag precision/recall, unknown-value false positives, verification time and result agreement across discovery and output channels. Do not merge these totals into the synthetic baseline or claim real-world recall from these seven hand-selected cases.
