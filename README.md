# Event Community LP

**国内の技術イベントとの出会いを、もっと身近に。**

技術イベント共有Discordコミュニティを起点に、カンファレンス・勉強会・ハッカソン・学生支援などの情報を見つけやすくするための個人開発プロジェクトです。

[![Discord参加者数（概算・自動更新）](https://raw.githubusercontent.com/nitr0yukkuri/nitr0yukkuri/main/assets/discord-community.svg)][discord-invite]

[discord-invite]: https://discord.gg/tkA5DDuqy5

## イベント共有鯖（技術イベント共有Discordサーバー）

「イベント共有鯖」は、エンジニアや学生向けに、国内の技術イベント情報を共有するDiscordサーバーです。カンファレンス、勉強会、ハッカソン、学生支援などの情報を共有し、イベントを探したり、まずは投稿を読むだけでも参加できます。参加はこちら：[Discordサーバーに参加][discord-invite]。

公開UIはコミュニティの紹介とDiscordで共有されたイベントに集中します。公式情報を確認・承認し、開催回・版・公開時刻ごとの明示許可を得たもののみを掲載し、検索・AI連携・運用機能は裏側に分離します。

**公開状況（2027年1月2日確認）:** [公開LP](https://techsaba.pages.dev/)・運営情報・参加ガイドと静的サイトマップは公開済み。ホームから学生支援・関西・ハッカソンのガイドへ移動できます。公開イベント一覧/APIは無効（404）、本番Discordの `/events` は未登録です。自然言語検索・MCP・新しい共有受信も本番公開前の段階です。未承認の仮イベントは表示しません。[公開境界](docs/architecture.md) / [公開手順](docs/deployment.md)

> 開発中のプロジェクトです。以下の実装済み項目はリポジトリ上の実装を指し、本番稼働や実ユーザーによる検証を意味しません。Discord参加者数はWebサービスの利用者数ではありません。

## Preview

以前の静的LPビルド（`npm run build` の出力）から取得したスクリーンショットです。最新の公開UIは下記URLから確認できます。

| デスクトップ | モバイル |
| --- | --- |
| ![LPトップ（デスクトップ）](docs/images/lp-desktop.png) | ![LPトップ（モバイル）](docs/images/lp-mobile.png) |

ガイド記事の例: [学生支援・スカラシップの探し方](docs/images/guide-student-support.png)

> 公開URL: [https://techsaba.pages.dev/](https://techsaba.pages.dev/)（Cloudflare Pagesの正規URL）。イベントカタログは公開ゲートを満たした後に有効化します。ローカルでは `npm ci && npm run dev` で確認できます。

## アイコン素材

プレゼン資料・文書向けのSVGアイコンは [`public/favicon.svg`](public/favicon.svg) です。白い背景に濃色の文字を置いたベクター形式なので、拡大しても輪郭が崩れません。

## 背景

- 技術イベントの募集情報が複数のサイトやSNSに分散している。
- 学生支援・交通費・宿泊費・懇親会・参加資格・登壇募集など、参加を判断するための情報を見つけにくい。
- Discordのリアルタイムな情報共有と、Webの検索性・継続的な情報参照を両立したい。

## Development status

| 領域 | 状況 |
| --- | --- |
| Astro LP / コミュニティUI | 公開済み。コミュニティ紹介・Discord参加・公開準備中の案内・3つの参加ガイド。人数表示やWebGPU描画をホームで起動しない |
| 静的ヘッダー / PWA | ビルド時にインラインコードのハッシュを生成するCSPなどの静的ヘッダー、公開ガイドの限定オフライン対応とリダイレクト修正をマージ済み。ローカルChromium・Cloudflare runtimeで検証済み、本番ヘッダー・オフライン動作は未確認 |
| Web配信 | 正規の公開LPはCloudflare Pages。別途同一リポジトリのWorkers Static Assets / Site Workerが稼働し、読み取り専用のカタログ/API/feed/sitemap経路を提供する設計（カタログは無効）。Pages Functionsは既存公開サイトのアダプターで、人数APIはSite Workerの集計スナップショットを読み取る |
| 人数集計API | Pages・Site Workerは同じKVの概算値、元データの取得日時と `stale` を返す。専用更新Workerを公開GitHubプロフィール集計JSONの取り込みへ切替済み（[#240](https://github.com/nitr0yukkuri/event-community-lp/pull/240)）。1月2日14:39 JSTに両APIで同じ値・時刻と `stale=true` を確認。新しい観測時刻の反映は未確認 |
| Event Publisher / D1 | 版管理・内部レビュー・開催回単位の公開許可。既存Gatewayの設定には旧ホストが残り、旧Publisherと新DBの取り込み契約も異なる。本番の切替・旧経路復旧は保留。URLだけの公開許可を復活させない |
| Discord `/events` | 閲覧専用・本人のみの応答・5件ずつの絞り込み。署名付きローカル統合テスト合格、指定ギルド・チャンネル・本人に限定する試験用制約も実装。本番コマンド未登録、実機応答未検証（`/event` 編集機能とは別） |
| Discovery / コミュニティ共有 | URL候補・限定的な公式JSON-LD抽出・ルール分類・非同期処理と専用受信Workerを実装。共有連携は初期状態で無効、共有だけでは公開されない |
| 公開カタログ / 通常検索 | SSR一覧・詳細・カテゴリ・検索・API・RSS・ICSの基盤を実装。宿泊費支援は確認済みの個別制度だけに一致。公開フラグは無効が既定で、実データ・許諾・運用ゲートの確認が必要 |
| SEO / GEO | メタデータ・sitemap・構造化データ・評価用質問セットの基盤あり。実際の検索順位・AI引用は未検証 |
| 計測 / SEO測定 | GA4はIDと設定確認フラグの両方がある場合だけ起動。Cloudflare Web Analytics・Search Consoleにも対応。リポジトリ既定の計測IDと、確認したWorker版のGA4・Cloudflare計測IDは空。正規LPの静的メタデータ・サイトマップは確認済み。Search Consoleの所有権・実収集状況・検索順位はこの確認では未検証 |
| Discord URL連携 | 許諾・運営者による明示共有を前提に専用受信WorkerとGo側の連携を実装。ローカル合成URLの契約検証済み。既存Discord Appを活用する方針だが、新経路の実Discord→LP連携は未検証 |
| AI検索 / 特化型モデル | 日本語の検索条件を抽出するMVP。週末・今月・来月の期間検索と宿泊費支援条件に対応。応募期限との混同時は確認を求める。ルールが取り残した短い語句が言い回しかどうかだけを Workers AI で判定する経路も実装（既定無効。条件の抽出はルールのみ）。実データでの精度評価は未実施 |
| MCP / Agent Skills | 読取専用MCP試験実装（無効）・6つのSkills（MCP同梱4つ）。認証付き本番パイロット準備と作品タグ逆引き、公式SDKローカル統合テストは実装済み。実ホスト・本番・ライセンス確認は残る |
| 英語対応 / 国際SEO・GEO | 低優先度の将来構想 |

**本番公開の前提:** Cloudflare設定、Discord認可・審査UI、情報取得元の利用条件、プライバシー・訂正窓口、実データ、staging検証が必要です。リポジトリの既定値ではカタログ・自然言語検索・インデックス登録・共有受信は無効です。正規LPでは静的サイトのインデックス登録のみ有効化済みです。従来のDiscord承認経路は新しいレビュー証跡と権限要件を満たすアダプターができるまでfail-closedとなります。

Connpass APIはサーバー側cronだけで使い、既存のcommunity_shared_urlsにあるイベントIDだけを取得します。共有Connpass URLがない間はAPIリクエストを送りません。結果は専用Editorの確認待ち候補として保存し、自動公開しません。上限とstaging構成は[Discovery設計](docs/discovery.md#connpass-api-定期取得-2026-12-23)を参照してください。

## Architecture

既存の Event Publisher アプリ1つをユーザー向けの接点として利用する方針です。接続維持・URL受信のGateway、署名付きコマンド応答、候補の登録・確認、公開Webの読み取りは責務と権限を分けます。現行Gatewayには旧Publisherの古いホスト名が設定されていますが、現在の投稿取り込み成功は未確認です。旧サービス・設定・DBを保全し、旧経路を復旧したり新コードを上書きしたりしないことが切替の前提です。[切替計画](docs/publisher-cutover.md)

```mermaid
flowchart TD
    A["Discord: existing Event Publisher app"]
    A -. "stale configured endpoint; restoration on hold" .-> B["Existing Gateway / legacy Publisher configuration"]
    B --- BL["Legacy data retained; no automatic migration"]
    A -. "explicit opt-in URL; new route not live" .-> C["Community ingress / Discovery"]
    C --> D["Private editorial review and approval"]
    D --> E[("D1: versioned events / publication grants")]
    E --> F["Shared read-only catalog / search contract"]
    F --> G["Site Worker: API / catalog / RSS / ICS"]
    H["Canonical Pages: Astro LP / guides"]
    A -. "unregistered /events" .-> W["Publisher interaction handler"]
    W --> G
    F -.-> I["Natural search / MCP (disabled)"]
    Q["Same-owner profile updater"] --> O["Discord invite API"]
    Q --> R["Public GitHub profile snapshot JSON"]
    N["Scheduled member-count Worker"] --> R
    N --> P[("KV snapshot")]
    P --> G
    H -->|"/api/members: read-only proxy"| G
```

図には保全中の既存設定・データとリポジトリ上の新設計を併記しています。破線は本番疎通未確認または未接続を示し、旧取り込みの稼働を保証しません。新しい共有経路と `/events` の実機検証、公開に必要な許諾・審査・運用ゲートは未完了です。共有URLの受信や公式情報の承認だけでは公開されません。開催回・版・公開時刻ごとの明示grant、または独立公式情報の有効な出典証拠に基づく明示grantが必要です。旧URL台帳からの自動許可はありません。公開Site Workerにイベントを書き込む経路はありません。トップページは静的HTMLを優先し、実験用のGPU描画は利用しません。

## Technology stack

| Layer | Technology |
| --- | --- |
| Web / rendering | Astro static HTML, Cloudflare Pages (canonical), separate Workers Static Assets and read-only Site Worker route adapters |
| Experimental graphics | Rust, WebAssembly, wgpu, WGSL compute/render |
| Browser runtime | Dedicated Worker, OffscreenCanvas |
| Backend / hosting | Cloudflare Workers; existing Pages Functions provide public route adapters |
| Storage | D1, KV |
| Discord / ingest | Discord HTTP Interactions and Go Gateway bridge, opt-in ingress, Discovery, private editorial Worker |
| Verification | Node test runner, cargo test, Playwright, Wrangler / workerd |
| AI search (experimental) | Rule-based intent preview; LLM and specialized model comparisons remain planned |
| Model research (planned) | Python, PyTorch / Transformers, LoRA / QLoRA, ONNX / quantization candidates |
| Agent integration (experimental) | Read-only Remote MCP (disabled by default), Agent Skills (SKILL.md) |

モデル・推論環境・MCP SDKなどの選定は比較検証後に決定します。

## Roadmap

国内向けの公開と情報品質を最優先にし、研究・拡張機能は公開の必須条件にしません。

| Priority | Scope | Tracking |
| --- | --- | --- |
| P0 | 公開基盤・認可・承認・データ整合性・セキュリティ | [#39](https://github.com/nitr0yukkuri/event-community-lp/issues/39), [#41](https://github.com/nitr0yukkuri/event-community-lp/issues/41), [#42](https://github.com/nitr0yukkuri/event-community-lp/issues/42), [#52](https://github.com/nitr0yukkuri/event-community-lp/issues/52), [#60](https://github.com/nitr0yukkuri/event-community-lp/issues/60) |
| P1 | 国内イベント検索・学生支援情報・鮮度・SEO・自然言語検索 | [#54](https://github.com/nitr0yukkuri/event-community-lp/issues/54), [#57](https://github.com/nitr0yukkuri/event-community-lp/issues/57), [#59](https://github.com/nitr0yukkuri/event-community-lp/issues/59), [#63](https://github.com/nitr0yukkuri/event-community-lp/issues/63), [#64](https://github.com/nitr0yukkuri/event-community-lp/issues/64) |
| P2 | 特化型モデル研究・品質評価・MCP・Agent Skills | [#65](https://github.com/nitr0yukkuri/event-community-lp/issues/65)–[#67](https://github.com/nitr0yukkuri/event-community-lp/issues/67), [#69](https://github.com/nitr0yukkuri/event-community-lp/issues/69)–[#73](https://github.com/nitr0yukkuri/event-community-lp/issues/73) |
| P3 | 英語ドキュメント・海外向けOSS配布・英語検索・国際SEO/GEO | [#74](https://github.com/nitr0yukkuri/event-community-lp/issues/74)–[#76](https://github.com/nitr0yukkuri/event-community-lp/issues/76) |

詳細な完了条件は [Issues](https://github.com/nitr0yukkuri/event-community-lp/issues) を参照してください。

### AI search & Event Search Model (experimental / research)

自然言語の質問から限定された検索条件をルールで抽出し、確認後に承認済みイベントの通常検索へ移動する試験実装です。未対応条件は確認を求めます。 [ADR](docs/search-intent.md)

目標例: 「関西で専門学生が応募できる、交通費支援付きのGoのイベント」（現行のルールベース解釈は専門学生の一般参加資格を未対応とし、確認扱いにします）

- LLMは検索意図の抽出に限定し、イベントの事実やSQLを生成させない。
- 通常検索・ルールベース・既存LLM APIを基準に、小型モデルの追加学習や量子化を比較する。
- 独立評価セット、条件抽出精度、p95レイテンシ、費用、フォールバックを検証する。AI検索の初期性能目標はp95 3秒以下（未測定）。
- 研究成果の優位性が確認できた場合にのみ独自モデルを本番採用する。

### MCP & Agent Skills (experimental)

読み取り専用のRemote MCP Server試験実装を追加。公開接続先は未確認で、公式SDK 2.5.0を採用し、実クライアント互換性の検証前は無効にします。 [MCP ADR](docs/mcp.md)

| Proposed tool | Purpose |
| --- | --- |
| `search_events` | 国内技術イベント検索。任意の `projectTags`（1〜3個）で作品の技術タグから参加候補を逆引き。一般参加資格・採択予測ではない |
| `search_scholarships` | 学生支援・応募条件検索 |
| `get_event_details` | 公式出典付きイベント詳細 |

Agent Skillsは [skills/](skills/README.md) に6つ収録し、MCP同梱は `find-tech-events`、`find-student-scholarships`、`find-hackathons`、`find-conference-opportunities` の4つです。コンテスト検索・応募資料準備は単体用です。明示共有の開催回grant、または独立した公式情報の審査済みsource policy・proofと開催回grantを満たす公開投影だけをMCPから参照します。利用条件・実ホスト互換性・配布ライセンス・本番稼働は未確認です。

MCPは既存検索ロジックを再利用し、サーバー側LLMなし・Cloudflare無料枠優先とする方針です。無料運用とクライアント互換性は実測・実機確認が必要です。

### Discovery & growth

SEO（検索エンジン）、GEO（生成AIの回答における発見・引用）、技術記事、コミュニティの口コミを異なる流入経路として検証します。MCPやSkillsはユーザーが導入する連携経路であり、公開による自動採用や検索順位の向上は保証しません。

国内の情報品質・利用者価値を優先し、海外向けには英語README・MCP・Skills・日本国内イベントの英語検索を低優先度で検討します。海外イベントの全面収集は初期スコープ外です。

## Data policy & operation

- Discordの会話を無断で収集・転載しない。許諾されたURL候補と独立して確認した公式情報を対象とする。
- 未承認情報は公開しない。学生限定・学生参加可・支援あり・募集中・未確認を区別する。
- 出典、確認日時、募集状況、公開停止を尊重する。
- 追加運用費は無料枠を優先し、上限・監視・停止手段を検証する。無償運用を保証するものではない。

## Local development

Node 22.24.0 で静的LPを起動できます。Rust/WebAssemblyの描画実験は通常のLP起動に不要です。

```sh
npm ci
npm run dev
```

静的成果物は `npm run build`、描画実験を変更した場合だけ `npm run build:wasm`（[固定ツールチェーン](docs/adr/2026-12-14-graphics-ci.md)）を実行します。Discordコマンド定義のローカル確認は `node scripts/register-publisher.mjs --member-catalog-only`（Dry Run、登録・認証情報不要）です。実登録は切替ゲート完了まで実行しません。

The public Discord invitation defaults to `tkA5DDuqy5`. Set `PUBLIC_DISCORD_INVITE_CODE` in `.env` to override it; an empty or invalid value disables the invitation. No token is needed for the LP. Event listings remain unavailable until the catalog is configured. The Site Worker uses `PUBLIC_CATALOG_ENABLED` at build time and `CATALOG_ENABLED` at runtime; both must be enabled after the release gates are met.

## Verification

```sh
cargo test --locked --manifest-path graphics/Cargo.toml
npm run lint
npm run format:check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
node scripts/check-static-headers.mjs
npm run check:site
npm run check:pages-compat
npm run check:discovery
npm run check:publisher
npm run check:mcp
npm run check:editor
npm run check:ingress
npm run test:d1
```

`npm run lint` runs pinned Oxlint first, then the ESLint compatibility guard for strict module parsing and exact global-variable checks. `npm run lint:fast` is optional local feedback only; it does not replace the full CI gate. Prettier remains the formatter. See the [lint compatibility contract](docs/lint.md).

See [Actions](https://github.com/nitr0yukkuri/event-community-lp/actions) for actual CI results. Local D1, Site Worker dry-run, and Pages compatibility checks do not establish production deployment or real Discord integration readiness.

## Documentation & deployment

- [Architecture](docs/architecture.md)
- [Deployment](docs/deployment.md)
- [SEO](docs/seo.md) / [静的セキュリティヘッダー・PWA検証](docs/static-security-headers.md)
- [Publisher architecture and runbook](docs/publisher.md) / [既存Gateway・旧Publisherを保全する切替計画](docs/publisher-cutover.md)
- [Discord から共有済みの公開イベントを閲覧する（/events）](docs/discord-member-catalog.md)
- [Discovery architecture](docs/discovery.md)
- [Discord community sharing and ingress setup](docs/community-sharing.md)
- [Discord Gateway presence runbook](docs/discord-gateway-cloudflare.md)
- [Editorial operations](docs/editor.md)
- [Search intent](docs/search-intent.md)
- [MCP](docs/mcp.md)
- [Privacy draft](docs/publisher-privacy.md)
- [公開準備の調査記録](docs/production-audit-2026-12.md)

Cloudflare resources, source permissions and the verified Discord application/endpoint must be checked separately. Do not register commands, replace legacy ingestion, migrate legacy data or enable unreleased production flags as a shortcut. Keep publication disabled until the applicable release gates pass.

## English overview

Event Community LP is a personal project evolving from a Japanese tech-event Discord community into a discovery platform for conferences, meetups, hackathons, and student scholarships in Japan. The public Astro LP and guides are served on Cloudflare Pages, with a separate Site Worker and gated catalog/discovery foundations. Legacy Discord ingress configuration and data are retained, but stale endpoint settings have not been restored and successful live ingestion has not been verified; the read-only `/events` command and new Discord-to-catalog route are not verified in production. Rust/WebGPU experiments remain in the repository, but the homepage does not load them. The experimental rule-based query preview and read-only MCP prototype exist in the repository, but MCP is disabled by default. The Agent Skills are draft, client-installable instructions that have not been distributed as released packages; specialized model research and international discovery remain roadmap items. Japan remains the primary event coverage; broader English support is a lower-priority extension.
