# Discordのロールと公式Webによるイベント分類候補

対応: #42 #43 #44 #47 #48 #53 #54 #60 #62。AI検索は #63 #64 #67 の既存のSearchIntent・公開D1検索と分離する。関係するBot PR: [event-link-guard #47](https://github.com/nitr0yukkuri/event-link-guard/pull/47)。コードの実装・合成fixtureの成功は実稼働・利用条件・許諾・実データ品質を示さない。

## 認可と分類の責務

- **設定で許可した運営者が意図的に投稿した公式イベントURL** のみ自動検知の対象。一般メンバーの投稿は共有ブリッジに渡さない（独立した既存のセキュリティモデレーションは別責務）。投稿者IDはGo Bot内の許可リスト照合にのみ使い、LPや外部AIには送信・保存しない。
- Discordの**運営者の投稿時に明示されたロールメンション** → 粗い分類候補。投稿者が所属するロールは分類に利用しない。
- 公式Web（許可済みJSON-LD、公式API） → 独立した事実候補と技術タグ。日時、一般/学生支援期限、費用、地理、開催形式、支援の有無や対象は公式情報で確認する。取得できない値は未確認。
- 運営者の確認・承認 → 内部承認済みの分類・イベント（まだ非公開）。対象開催回・承認版・公開時刻の明示grantが有効な場合のみ外部公開する。役割ヒントのみで事実を確定、自動掲載、公開済みの変更をしない。
- 閲覧者のロール → 任意のフィルタ。閲覧・編集の認可とは別。
- Web自然文検索 → 既存の解釈・明示確認・検証済みフィルタ・公開DB検索。モデルにイベント事実やSQLを生成させない。Discordデータを外部AIへ渡さない。

## 固定19ヒント

`shared/catalog/facets.mjs` を分類・検索・Discord閲覧の正規語彙にする。実ロールIDはBotホストの設定で対応付ける（未設定のロール・管理者・Bot・@everyoneは分類に利用しない）。

| 軸 | ヒント |
|---|---|
| category | conference / hackathon / meetup |
| support | yes |
| topic | frontend / backend / infrastructure / mobile / security |
| region | kansai / kanto / tokai / kyushu / hokkaido / tohoku / hokuriku_koshinetsu / chugoku_shikoku / overseas |
| format | online |

例: `topic:infrastructure` は候補であって、Webの公式タイトル等から得たAzure/Kubernetes等の技術タグを自動変更しない。ロールが無くても公式Web分類は機能する。候補が競合すると確認画面で明示する。1つの投稿に複数URLがある場合はBotでヒントを付けない。公式URLから複数イベントが抽出された場合も、個別候補にロールヒントを適用しない。

## 非公開の保持・処理

```text
許諾済み共有チャンネル → Go Bridge（運営者照合・明示mention→固定ヒント）
→ 認証・guild/channel・公式URL・ヒント許可リスト確認
→ community_shared_urls + community_role_hints（短期・非公開）
→ Discovery/Connpass公式抽出・既存分類ルール → レビュー表示
→ 運営者の登録・項目別公式出典・承認（内部 public_events・まだ非公開）
→ 開催回・承認版・公開時刻の明示grant → community_events
```

正規URLと固定ヒントの複合PKで重複排除し、同一値の再送では加点や保持期限の延長をしない。最大7日を読み取り条件とし、Discoveryの定期purgeで期限経過分を最大100件ずつ削除する。候補の審査終了・共有URLの削除でもヒントを削除する。公開済み・却下済みの候補には追加しない。投稿本文、投稿者、メッセージID、メンションされた生ロールID、閲覧者やロール選択履歴は保存しない。ヒントは公開projection、公開API、フィード、MCP、外部AIへの入力に含めない。

## 導入ゲート（未実施）

1. #42の許諾・利用条件・停止/撤回方針を確認する。既存URLの許諾だけではロールヒント送信の許諾とみなさない。対象チャンネルに追加のデータ利用を明示し、必要な同意を得る。許諾がなければ無効のまま。
2. 正規migrationを0021まで検証済みのステージングD1に順番に適用し、Discovery、Editor、Ingressを同じschemaに合わせて更新する。0019自体は短期ヒントを追加するmigrationであり、公開ビューと既存のevent revisionを書き換えない。0020/0021の明示grantと独立公式情報の公開境界も適用する。
3. Ingressの `ACK_OPERATOR_ONLY_SHARING=true` は、Bot側で `COMMUNITY_SHARE_OPERATOR_IDS` に運営者を明示設定し、許可チャンネルの運営者の意図した共有だけが送信されることを検証した場合に限る。未設定・不正なBot設定の共有は fail closed。Ingressは投稿者IDを受信しないためこの前段照合を信頼し、別途認証・許可guild/channel・公式URLで検証する。Ingressの `SHARE_ROLE_HINTS_ENABLED` と `ACK_COMMUNITY_ROLE_HINTS` はどちらも初期値false。Bot側も別PRの `COMMUNITY_SHARE_ROLE_HINTS_ENABLED`・`ACK_COMMUNITY_ROLE_HINTS` は初期値off。既存のURL共有のみのpayload形式はそのまま使用できるが、共有の有効化には運営者限定ゲートも必要。
4. 許諾後にテストギルド・チャンネル・実ロールIDへのマッピングを確認する。先に受信側を更新し、その後Botのヒント機能を有効にする。ロールヒント送信の停止はBot側フラグをoff、Ingress側もoffに戻す。公開・審査や検索のfeature flagは独立を維持。
5. 1件の共有→公式抽出→分類提案（ロールなし、競合、複数URL/複数候補）→人間が登録・出典確認・承認（まだ非公開）→開催回・承認版・公開時刻の明示grant→Discord/Web一致→revokeまたはunpublishで公開停止をステージングで確認する。新しい本番権限、過去ログ収集、外部AI API、実ソースの取得範囲拡張は今回対象外。

Connpassは既に許可された共有済みイベントIDのサーバー定期取得のみ。新規共有URLを汎用候補に重複登録せず、APIだけで非公開候補化する。旧未審査のexact URL待機候補のみAPIレビューへ引き継ぐ。一般募集期限等がAPIで取得できない場合は未確認のまま運営者が公式ページで確認する。異なる公式URL別名の統合は #53 として残り、共有記録を推測しない。

## 評価の残作業

合成fixtureでは契約・公開境界・競合・重複・期限・手動確定を検証する。実際の分類precision/recall/F1、ロール候補と公式分類の一致/競合率、誤公開0、運営確認時間、掲載後訂正、実運用コストは #62/#79 で別途測定する。既存のAI検索のモデル比較・データ収集方針（#50/#65/#67）を越えて新しいモデルやAI APIを追加しない。

### 訂正・撤回・プライバシーの運用

[Discord Developer Policy](https://support-dev.discord.com/hc/ja/articles/8563934450327) と [Developer Terms of Service](https://support-dev.discord.com/hc/ja/articles/8562894815383) の目的外利用・開示・保持/削除に関する要件、必要なIntent/審査を確認する。実運用前に運営者の明示共有チャンネル、Web掲載の目的、対象URL・短期ヒントの保持期間と利用先、訂正・削除依頼の窓口を告知し、必要な同意と公式取得元の利用条件を確認する（法的な適合や参加者の許諾を取得済みとはみなさない）。普通の利用者の投稿、DM、非公開領域、過去の履歴を収集しない。

削除の依頼を受けたら運営者が対象公式URL・公開版を照合し、まず対象開催回の明示revokeまたはunpublishでWeb・Discord・Feed・MCPから公開停止する。旧URL台帳だけでは共有公開grantにならない。必要に応じて認可された管理経路で共有URL記録を削除し（短期ヒントはcascade削除）、残る未公開候補を却下・削除する。Discord上の投稿削除だけでは外部記録は自動削除されない。既存URL記録の保持は #42 管理方針に従い、短期ロールヒントは7日上限。エラー対応や削除依頼の際に投稿内容、利用者名、DiscordのIDを新たに保存・公開しない。
