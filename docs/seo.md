# SEO strategy

## Goal and intent
Optimize for actual Discord participation, not impressions alone. Search volume/competition have not been measured. Initial hypotheses:
- "技術イベント Discord", "エンジニア 勉強会 Discord", "技術イベント 情報共有": homepage / community membership.
- "技術カンファレンス 学生支援", "学生 スカラシップ カンファレンス": implemented guide routes with official links and application caveats; indexing is gated and demand is unmeasured.
- "ハッカソン 学生 探し方", "IT 勉強会 探し方": implemented evergreen discovery guides; indexing is gated and demand is unmeasured.
- "イベント共有鯖": branded homepage.
Do not promise to rank or manufacture pages for every keyword. Build useful content only with verified official URLs, dates, original editorial notes and review dates. Do not copy private Discord messages. Clearly distinguish event organizers from this community. Expired listings should remain useful, be archived or removed with correct status; do not publish fake dates. Do not use Event markup on this generic community landing page.

## Technical SEO
- Static Astro HTML contains the community introduction, Discord invitation and event section. The home page stays intentionally simple; no essential text depends on WASM, WebGPU or API success.
- Title, description, og:site_name, locale, favicon, canonical (configured origin), WebSite JSON-LD (production only) and a Japanese 1200×630 OGP image are implemented. The OGP source is `public/ogp-source.png`; the build copies it to `public/ogp.png`. The home page has no FAQ section.
- robots.txt allows crawling so noindex can be read; sitemap lists only canonical indexable production URLs. Unconfigured builds intentionally noindex. Production enablement must follow verified domain and invitation. Verify noindex headers on Wrangler preview and staging deployments.
- 404 page prevents default SPA fallback; verify actual HTTP 404 on the Site Worker deployment. Redirect duplicate production origins to canonical URL; do not block CSS/JS/WASM from crawler.
- Search console ownership, URL inspection, sitemap submission and index status checks after deploy. No index guarantee.

## Performance
Targets at real-user p75: LCP <=2.5s, INP <=200ms, CLS <=0.1. Lighthouse lab tests are not equivalent to field metrics. Keep GPU optional, initialize after window load/when visible (implemented; measure effect), limit DPR/count/FPS and reserve layout dimensions. Measure mobile and desktop with GPU enabled/disabled, cold/warm cache; track WASM transfer size, first render, main-thread long tasks and long sessions. Establish budgets from baseline, avoid fake scores.

## PWA behavior
The manifest, icons and service worker registration are included on the homepage, guides, 404 page and Worker-rendered catalog pages. The service worker caches a small static shell, updates eligible same-origin pages and assets network-first, and skips responses marked `private` or `no-store`. Catalog data remains online-only to avoid stale event and publication status. Uncached offline navigations show the dedicated offline page. Browser installation UI varies by platform; this site does not show a custom install button.

## Growth and measurement
After verifying the production property, use Search Console to review queries, impressions, clicks, CTR, indexed URLs and submit the canonical sitemap. When GA4 is explicitly configured and enabled, it records page views, `discord_invite_click` and `official_event_click`; these count clicks, not Discord joins, event registrations or attendance. Analytics IDs default to empty. Compare dated member snapshots separately. Link from portfolio, GitHub and relevant original articles. No purchased links, keyword stuffing or mass generated pages. See [outcome measurement](outcome-measurement.md) for metric definitions and the privacy-safe monthly reporting template.

As of 2026-12-27, the public Pages host `https://techsaba.pages.dev/` serves an indexable homepage with a self-canonical; `robots.txt` points to a sitemap containing nine URLs. The Cloudflare account's Worker subdomain was subsequently migrated from `nitr0yukkuri.workers.dev` to `tsaba.workers.dev`. The old Worker URL-prefix property remains the connected Search Console property, but that hostname no longer routes. The current root Worker is `https://event-community-lp.tsaba.workers.dev/`; Cloudflare keeps `PUBLIC_INDEXABLE=false`, its `/sitemap.xml` is empty, and its build-time `PUBLIC_SITE_URL` points to the Pages canonical. The old property's sitemap error and zero discovered pages describe the former hostname, not the Pages site or current Worker. Do not use those reports as a current search baseline. Adding/verifying the Pages URL-prefix property and submitting its sitemap remain account-side work. Recheck after deployment or canonical-host changes.

## Official references
- https://developers.google.com/search/docs/fundamentals/seo-starter-guide
- https://developers.google.com/search/docs/fundamentals/creating-helpful-content
- https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
- https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls
- https://developers.google.com/search/docs/appearance/site-names
- https://developers.google.com/search/docs/appearance/structured-data/sd-policies
- https://developers.google.com/search/docs/appearance/structured-data/event
- https://web.dev/articles/vitals
- https://developers.cloudflare.com/pages/configuration/preview-deployments/

## Publisher expansion
Static guides and server-rendered approved event pages provide indexable text, direct official source links, and conservative event schema. A deterministic 1200x630 PNG is generated at build and referenced via absolute canonical-origin OGP URLs when configured. Verify actual X/Discord preview in production. See docs/publisher.md and geo/README.md. The controlled 30-question benchmark has no recorded results; Issue #134 is a small exploratory manual check, not a benchmark or traffic measurement.

## GEO editorial layer
Six evergreen guides and a guide hub provide direct answers, comparison criteria and internal links. Guides are not current event listings and synthetic examples are labelled. The category-specific explanation block (`editorialSection` / `categoryContent`) is shown only on unfiltered category pages, not on filtered or paginated URLs, to avoid repeating the same text across near-duplicate pages. It was removed during the 2026-12-10 simplification and restored later. The catalog shows official source links; no internal field-evidence URLs or candidate data are exposed. BreadcrumbList describes visible guide navigation and event hierarchy; it is not an AI-ranking feature. Keep category indexing opt-in and do not seed fake records. Google official guide: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide

## Guide indexing gate
- Keep `PUBLIC_GUIDES_INDEXABLE=false` by default. Before opting in, review all seven allowlisted routes and verify their outbound sources and claims. The flag is subordinate to the verified production origin, valid invite and `PUBLIC_INDEXABLE=true`. The generated static sitemap, runtime sitemap, route robots metadata and homepage footer link share this gate.
- The mobile tab bar always links to the guide hub so people can find it from the site. That navigation does not change page robots metadata or sitemap membership; those remain controlled by the indexing gate above.
- Confirm all guides remain useful to a person, avoid event facts that have expired, and contain original instructions rather than keyword variants. Do not add publication/update dates unless an editor actually reviewed the page on that date.

## AI search launch gate and measurement (#13 #14)
- OpenAI OAI-SearchBot supports search discovery; GPTBot is a separate training preference. Existing robots policy remains unchanged; decide training policy explicitly before launch. https://developers.openai.com/api/docs/bots
- Check Googlebot, Bingbot, OAI-SearchBot and PerplexityBot in Cloudflare AI Crawl Control, bot policies and WAF. Use verified bot signals or official published IP ranges, not user-agent-only security exemptions. Maintain rate limits and do not expose previews. https://developers.cloudflare.com/ai-crawl-control/features/manage-ai-crawlers/
- Confirm canonical domain and redirects, noindex headers for preview and unpublished records, sitemap and real crawler HTTP responses. The operator diagnostic is not proof of indexing. No Cloudflare account settings have been changed.
- Verify Google Search Console ownership and its generative AI inclusion/performance settings where available. Verify Bing Webmaster Tools ownership and AI Performance citations. https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/
- The GEO evaluation design separates model, region, language, search setting and experiment, with exact-origin citations, repeated-trial deduplication, question-level averages and factual-error checks. Issue #134 records exploratory answers to two prompts; there is no repeated controlled baseline or traffic measurement.
- Do not add llms.txt or special markup merely to claim AI optimization; prioritize useful publicly verified content and crawlability. No ranking or citation guarantee.

## First-hand and primary source editorial evidence
The student support guide includes dated closed recruitment examples from SRE Kaigi and ABEMA, and an official CloudNative Days student LT record. They are editorial comparisons, not current open listings; no automatic D1 seeding or approval bypass. The organizer's published Qiita article and official session page are linked. After a verified canonical site is launched, the article author may add a relevant reference to the matching guide/catalog. No external article or profile edited and no backlink claimed. See docs/launch-distribution.md.

The GEO probe detects nonempty Disallow directives, missing/duplicate/foreign sitemap URLs, canonical mismatch and targeted noindex. It excludes the allowlisted guide routes from its dynamic event-page sample and flags a partially published guide set; no guide routes is valid while indexing is gated. Dynamic page checks are sampled, not exhaustive. No live probe or index measurement until canonical launch.

Experimental scholarship report (/scholarships/report/) summarizes a single SQL snapshot of currently approved JP events and individual programs, with separate denominators, unknown counts and timestamp. No fake statistics, no national representativeness claim. SCHOLARSHIP_REPORT_ENABLED is off by default; page remains noindex and is not in sitemap until editorial/index review. Requires real published data before launch.

## Built-page audit (2026-12-18, synthetic production build)
`scripts/check-production-seo.mjs` audits every built page: one `h1`, robots meta present, sitemap membership equals indexability, title 10–70 and description 40–160 characters. Indexable/site pages also require a self-referential canonical and Twitter meta; the noindex offline utility page is exempt from social metadata. This is a structural check only; it measures no ranking, indexing or AI citation.

Remaining SEO work and launch gates:
- The seven allowlisted guide pages remain `noindex` by default; `/ai-tools/` always remains `noindex`. To index guides, set `PUBLIC_GUIDES_INDEXABLE=true` only after an editor has checked every guide for accuracy, usefulness, source links, and stale claims. The flag is subordinate to `PUBLIC_INDEXABLE`, a verified HTTPS origin, and a valid invite. It updates `GuideLayout`, the static and runtime sitemaps, and the homepage footer link together. Preview/staging defaults and browser tests keep guides noindex. This makes discovery technically possible; it does not prove indexing, rankings, or AI citations.
- The simplified homepage (#94 #129) has about 250 characters of body text and no FAQ; `faq` in `shared/site/seo.mjs` is unused. The e2e test pins that simplicity (`#faq` must not exist). Re-adding explanatory text is a design decision, not a defect.
- Guides carry no visible update date or `Article` markup. Add a reviewed-on date only when an editor actually reviews the page.
- Google Search Console / Bing ownership, real crawler reachability and the training-crawler policy remain launch gates (#10 #13); the public preview was still `noindex` when checked on 2026-12-17.
