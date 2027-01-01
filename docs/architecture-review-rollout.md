# アーキテクチャレビュー後の導入・障害対応

この文書は設計・検証の手順であって本番有効化の宣言ではない。運営者が明示的に投稿する個別イベントの公式公開 URL から開始し、一般会員の通常投稿、履歴、投稿本文、個人の保有ロールを LP に収集しない。既存 Link Guard の安全対策は別の用途・許諾・ログである。

## 公開前の条件

1. [#42](https://github.com/nitr0yukkuri/event-community-lp/issues/42) に従い、許可した専用チャンネル・実際の運営者・掲載対象・運用告知・訂正／撤回窓口を確認する。運営者本人から始める合意だけで、実チャンネルの通知・利用者の許諾・掲載権限が完了したとはみなさない。
2. 公式の個別イベント URL のみ許可し、シリーズ共通 URL、認証付き URL、個人情報入り URL、提供元が禁止する取得を行わない。Connpass は承認された公式 API 利用範囲内だけ。検索者の条件で公式サイトにオンデマンド取得を行わない。
3. Go Bot の変更は [event-link-guard #47](https://github.com/nitr0yukkuri/event-link-guard/pull/47) と [#48](https://github.com/nitr0yukkuri/event-link-guard/pull/48) を順にレビューし、対応する LP の [#199](https://github.com/nitr0yukkuri/event-community-lp/pull/199) と [#200](https://github.com/nitr0yukkuri/event-community-lp/pull/200) の変更を先に isolated staging で確認する。新しい field や migration を先行稼働させない。実ロール・運営者 ID をリポジトリに書かない。
4. 元投稿の送信前再確認を有効にする場合、短時間メモリ内のメッセージ参照と同じ許可チャンネルからの再取得も告知に含める。LP へ送信／保存する識別子やログを追加しない。投稿変更・削除後は未送信の再送を中止し、既に受理・公開された情報の訂正／撤回は管理者手続を用いる。

## staging 合成データの確認手順

- 無効状態・許可外チャンネル・一般会員・不正署名は利用不可。運営者による明示の公式 URL 投稿だけが候補として受理される。分類ロールは提案であり、公式取得・項目別確認・承認を代替しない。
- 同じ URL の再送、429、一時的な接続エラー、変更／削除、候補待機と公開未承認を確認する。再送が受理されない場合に既存候補や編集者の判断を上書きしない。
- 公式情報とロールのヒントが食い違う架空イベントを審査し、正式な分類だけが検索可能になり、開催期間・一般募集期限・学生支援期限が独立することを確認する。
- Web、Discord の閲覧専用 `/events`、適用する場合の RSS／ICS／MCP で同じ承認済み・明示grant済み開催回を確認する。承認だけでは非公開であること、別開催回・版や旧URL台帳にgrantが継承されないことも確認する。公開停止後、新規取得では全経路から除外する。取り消し後も表示された古い Discord 応答や第三者キャッシュは自動撤回できると約束しない。
- ローカルの `npm run test:d1` は架空データの workerd/D1 を使い、共有・昇格・承認・検索・公開停止を試験する。PR #199/#200 の署名付き Discord 応答テストと合わせて実行する。実 Discord と外部サイト・本番環境では実行しない。

## 運用ログと容量

Discovery Worker は有効な cron 実行の後に `discovery_health` を一度だけ記録する。対象は候補状態ごとの有効件数、まだ削除されていない期限切れ件数、最も古い REVIEW 候補の更新日時からの経過秒、今回の D1 読取行数（取得できない場合は null）のみ。定期処理の既存 `discovery_tick` には期限切れ削除件数も記録する。候補 URL、投稿／編集者 ID、取得内容は出さない。両 Discovery 機能が無効なら追加の集計 SQL は実行しない。

- 候補件数の上限は 1,000。10 分ごとに集計して毎回 1,000 行読むと仮定すれば 144,000 行／日相当。これは単純な見積もりで、D1 の実測や他 Worker との合算課金を示さない。実際の `rows_read` とアカウント全体の使用量で判断する。
- REVIEW の古いもの・FAILED・期限切れ残数が増える場合は処理枠をむやみに拡大せず、許可された候補を編集経路から確認する。集計の失敗は、成功済みの候補処理を再実行する理由にしない。
- Bot の受理件数は運営者投稿から ingress が受理した数。公開成功やユニーク開催回数ではない。Bot の再起動で累積カウンタはリセットし、候補 expiry と公開後データの保持期間は別に扱う。
- 共有 URL 台帳の容量 10,000 と保持期間／削除作業は [#42](https://github.com/nitr0yukkuri/event-community-lp/issues/42) と [#61](https://github.com/nitr0yukkuri/event-community-lp/issues/61) の運用条件として残る。キュー満杯や REST 不可時は運営者が再共有する。履歴バックフィル、無制限の自動再送、URL を保存する新しい Queue は追加しない。

## 共有 URL と開催回

`0014_community_shared_urls.sql` は canonical URL と初回共有日時のみを保持する。旧 `0016_community_shared_url_lookup.sql` は identity と共有URLを照合したが、同じURLを別年の開催回に再利用すると、どの回が共有されたか識別できなかった。

現行の `0020_community_occurrence_grants.sql` は開催回・承認版・公開時刻の明示grantとrevokeを要求する。URL台帳の旧記録からgrantを自動継承しない。運営者は個別開催URLを選び、対象開催回を照合し、[Editor](editor.md)の手順で明示許可する。`0021_independent_official_publication.sql` は独立取得した公式事実の有効な出典policy・版ごとの証拠・明示grantを別経路として追加する。Discord由来データをこの経路へ流さず、policyの初期値は空、自動取得は許可しない。公開経路は同一の `community_events` を読み、revoke・unpublish・policy失効/撤回で新規取得から除外する。別名統合、canonical redirect、投稿単位の追跡は [#53](https://github.com/nitr0yukkuri/event-community-lp/issues/53) の残作業であり、自動統合は行わない。障害時には公開offを維持し、旧URLのみの公開viewに戻さない。 [台帳収束手順](catalog-ledger-reconciliation.md)を参照。

## 性能検証と次の判断

PR #199 の同一 head のローカル k6 500-VU 試験は初回 133/6,000 リクエストが失敗（2.21%）し、再実行で成功した。タイムアウトの原因や本番容量は確定していない。[#190](https://github.com/nitr0yukkuri/event-community-lp/pull/190) はローカル Node bridge、body materialization、応答サイズを計測して HTTP／Worker／D1 の差を切り分ける診断の変更であり、実ユーザーの処理能力保証ではない。統合後の CI で同じ合成条件・p95/p99・失敗率・D1 rows_read・応答サイズを確認する。

Discord は同じ公開 API の 30 件ページに対して window を指定し、DBから最大6件（表示5件＋次ページ判定1件）だけを取得する。公開停止を確実に反映するため毎回再取得する方針を維持する。通常Web/APIのページ契約は変更しない。導入順序・計測値は [Discord閲覧](discord-member-catalog.md) および [性能評価](performance.md) を参照する。別 DB、検索モデル、キャッシュ、サービス分割を先行導入しない。
