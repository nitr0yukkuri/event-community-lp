# Event Community LP

**国内の技術イベントとの出会いを、もっと身近に。**

Discordの「イベント共有鯖」を起点に、カンファレンス・勉強会・ハッカソン・学生支援の情報を見つけやすくするプロジェクトです。

[公開サイト](https://techsaba.pages.dev/) · [Discordに参加][discord-invite] · [参加ガイド](https://techsaba.pages.dev/guides/)

[![Discord参加者数（概算・自動更新）](https://raw.githubusercontent.com/nitr0yukkuri/nitr0yukkuri/main/assets/discord-community.svg)][discord-invite]

[discord-invite]: https://discord.gg/tkA5DDuqy5

## できること

**公開済み**

- Discordで国内の技術イベント情報を共有・閲覧する。
- Webの参加ガイドから学生支援、関西のイベント、ハッカソンの探し方を調べる。

**実装済み・公開準備中**

- イベント一覧・詳細、開催地域・カテゴリ・技術タグ・募集期限・学生支援での検索。
- 共有URL候補の取り込み、公式情報の確認、開催回ごとの審査・公開許可。
- Discordの閲覧専用 `/events`、自然言語検索、読み取り専用MCP・Agent Skills。
- 静的CSP・PWAの改善はマージ済み・ローカル検証済み（本番の実ヘッダーとオフライン動作は未確認）。

> 2027年1月2日時点、公開イベント一覧/APIは無効（404）、`/events` は本番未登録です。新しいDiscord→LPの連携は合成データで契約を検証済みですが、本番の接続・動作は未確認です。公開済み機能と未公開の実装を区別しています。

![学生支援・スカラシップの探し方のガイド掲載例](docs/images/guide-student-support.png)

*参加ガイドの掲載例（以前のビルド）。最新のUIは[公開サイト](https://techsaba.pages.dev/)で確認できます。*

## ローカルで起動する

Node.js 22.24.0 が必要です。通常のLP起動にDiscordトークンやRustツールチェーンは不要です。

```sh
npm ci
npm run dev
```

基本の検証：

```sh
npm run lint
npm run format:check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Discordコマンドの定義だけを確認する場合は `node scripts/register-publisher.mjs --member-catalog-only`（登録しないDry Run）を使います。WorkerのDry Run、D1・CSP・PWA・描画の検証は[開発・公開手順](docs/deployment.md)と[CI](https://github.com/nitr0yukkuri/event-community-lp/actions)を参照してください。

## システム構成

新しいイベント公開経路の設計です。現在の本番接続を表すものではありません。

```mermaid
flowchart TD
    A["Discord / 明示的なURL共有"] --> B["候補登録・公式情報の確認"]
    B --> C["D1 / 開催回の審査・公開許可"]
    C --> D["読み取り専用の検索・API"]
    D --> E["Web / Discord / MCP"]
```

- **Web:** Astro、Cloudflare Pages（公開LP）、別の Site Worker（カタログ/API）。
- **Discord:** 既存Event Publisherアプリを接点とする方針。Gateway、コマンド応答・候補登録・確認は責務と権限を分ける。
- **データ:** Cloudflare D1（版管理されたイベントと公開許可）、KV（人数スナップショット）。人数APIは元データの取得日時と `stale` を返す。参加人数はWeb利用者数ではない。
- **検証:** Node.js、Playwright、Wrangler/workerd。Rust/WASM/WebGPUの描画実験は保持しているが、ホームでは起動しない。

[詳細な構成図・データ境界](docs/architecture.md) · [Publisher切替計画](docs/publisher-cutover.md)

## 公開・データの方針

公開対象は公式情報を確認し、開催回・版・公開時刻ごとの明示的な許可を得たイベントのみです。Discordの会話の無断収集や、URLだけを根拠とする自動公開は行いません。出典・確認日時・未確認情報・公開停止を尊重します。

旧Gatewayの設定には古いホスト名が残り、旧データは保全中です。取り込み復旧・新しい公開機能の有効化は、認可・許諾・実データ・運用の検証を満たすまで行いません。無料枠優先ですが、無料運用を保証するものではありません。

## ドキュメント

- **設計・開発:** [Architecture](docs/architecture.md) / [Deployment](docs/deployment.md) / [Issues・ロードマップ](https://github.com/nitr0yukkuri/event-community-lp/issues)
- **Discord・情報収集:** [URL共有](docs/community-sharing.md) / [/events](docs/discord-member-catalog.md) / [Discovery](docs/discovery.md) / [編集・審査](docs/editor.md)
- **Web・検索:** [SEO](docs/seo.md) / [自然言語検索](docs/search-intent.md) / [MCP](docs/mcp.md) / [Agent Skills](skills/README.md)
- **品質・運用:** [計測・性能](docs/performance-results.md) / [静的セキュリティ・PWA](docs/static-security-headers.md) / [公開準備の調査記録](docs/production-audit-2026-12.md)
