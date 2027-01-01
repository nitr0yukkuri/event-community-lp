# カタログD1の履歴収束（運用手順・本番変更なし）

この文書は #213 の開催回単位の公開許可、#214 の独立した公式情報の審査を前提にした**作業計画**であり、本番 migration、binding 切替、公開許可・機能有効化の承認ではない。

## 読み取り調査の結果（2027-01-01 JST）

- Site Worker `event-community-lp` Production の実 `EVENTS_DB` binding は root `wrangler.jsonc` の `event-community-catalog`と一致。公開カタログの主DBとしてこの同一IDを維持する。
- 別Worker `event-community-publisher` Production の実 `EVENTS_DB` は `event-community-catalog-production`。これは別DBで、古い名前のmigration履歴（0008以降に相違）があり、承認済み件数1。現代のSite DBは events/public_events/community_events/shared URLs 全0。集計のみで、イベント名・URL・本文・識別子・資格情報は調査していない。
- root DBの0001〜0018相当の51個のアプリスキーマ定義は、正規化長と軽量fingerprintで50個一致。唯一 `community_events` は従来の public_events 参照ではなく共通URLとpublication evidenceの直JOIN。実ledgerには `0019_community_direct_join.sql` があるが、repositoryの `0019_community_role_hints.sql` のtable/index/2 triggerは存在しなかった。歴史的なmigrationファイルそのものは未回収。これは観測された定義と履歴であって、過去のファイル内容の復元ではない。
- 合成SQLite: 0001〜0018 → 観測済み直JOIN → 正規の0019 → 0020 → 0021 と、新規DBの正規順は全アプリスキーマで一致した。integrity/foreign key検査正常。既存共有URLは保ったまま旧URL単位の許可を開催回grantへ移さない。
- Free planの当時の余力を確認したが、利用量は共有され変動するため料金・可用性は保証しない。MCP pilotの事前ゲート、WAF/停止手段の実証はまだ完了していない。

## 2027-01-01 更新結果（Web側のみ）

- 運営者の明示承認のもと、Site の正本 D1 UUID を変えず、正規0019・0020・0021のみ適用。適用直前にワーカーbinding・未適用ファイル・Time Travel復元ポイント・スキーマ・件数を確認した。
- 適用後の全73アプリスキーマ定義は正規の新規DBと一致、ledgerは正規21ファイルと既知の追加履歴1ファイルだけ、未適用なし。`PRAGMA foreign_key_check` に不整合なし。公開grant・独立出典policyを自動作成していない。
- 旧Publisher DBは更新・削除・コピーしていない。WebカタログとMCPの公開offを維持し、トップ200・カタログAPI404・staging MCP404を確認した。現在稼働するGatewayの送信先である旧Publisherのbindingやコードは変更していない。
- 以下は当初の収束手順として保持する。次のwriter統合は [Publisher cutover](publisher-cutover.md) の別手順・明示承認と検証が必要。

## 正本の方針

[architecture](architecture.md) の設計は同じカタログD1をSite/MCP reader、認証済みPublisher/Editor/Discovery writerが利用する構成。root DBを将来の正本とすることを推奨する。ただし古いPublisherのDBを今すぐ切り替えない。旧DBの既存レコードは保存し、別途運営者が権限・公開根拠・正しい開催回を確認し、必要なら公式情報を再取得・独立審査して登録する。利用者の投稿や旧承認を無条件に複製・公開しない。古いDBとWorkerの停止、binding変更、データ移動は別のレビューと明示承認を必要とする。

## 承認前・dry-run

1. 現行の本番 Cloudflare account ID、Worker名、active version、実bindingの不変DB UUID、writerごとの経路（Gatewayからのingest、Publisher、Editor、Discovery）、対象Discordアプリ・許諾・運営者を再確認する。秘密値をログ/チャット/PRへ表示しない。未確認のwriter、プラン、WAF、停止経路があれば中止する。
2. rootの公開フラグとMCP pilotはoff。既存writerを安全に止める計画、キュー排出・再処理の手順を用意し、他用途のBotと静的サイトは維持する。停止/再開操作自体も承認の対象。
3. 固定SELECTで両DBの `d1_migrations` 名と全 `sqlite_schema` を照合し、個別行は読まない。D1自身の管理tableとNULL SQLの自動indexは比較対象外。未知の差分は中止。root側は上記既知の追加ledger名のみ例外候補で、正規0019の欠落は許容しない。
4. fresh及びlive模擬の両方で、正規の0019、0020、0021を順に適用するlocal D1/SQLiteテスト、全schema比較、信頼境界と開催回grantの回帰、Site・Discord・MCP実経路の合成試験、整合性チェック、ロールバック手順を試す。本番へテストレコードを作らない。歴史的な直JOIN migrationを捏造して追加したり、既存ledger行を書き換えたりしない。
5. 対象DBを固定する専用configをレビューする。独立に実Dashboardで確認したCloudflare account IDと、実稼働Site Workerの `EVENTS_DB` bindingに紐づく不変DB UUIDを、Wranglerが現在選択しているaccount（`wrangler whoami` 等の読み取り確認）・対象configのaccount・DB UUID・既存root configのUUIDと全て照合する。同じDB名やschema fingerprintだけでは一致とみなさない。staging/legacy publisher DBを指定しない。migration前のTime Travel bookmarkを運営者の安全な記録先へ保存する。必要なバックアップexportは機密データの扱い、保存先、期限、暗号化と復元訓練を別承認で実施。復元可能な期間も確認する。初回に本番復元を試さない。

## 明示承認後にのみ実施する作業

- writerを安全に停止し集計・版を再確認。独立確認済みaccount ID/実binding UUID/config上の対象UUIDを直前に再照合し、pending migration名の完全一致を確認し、レビュー済みの正規0019→0020→0021を順に適用する。Wranglerの `d1 migrations list` で既知追加名が適切に履歴として残り、これら正規ファイルだけがpendingであることを実機で確認してから作業する。順序や履歴挙動が異なる場合は実行せず中止する。
- D1を他DBへ切り替えず、旧DBは保存する。migration並行実行・無断export・原本削除・手動ledger書換え禁止。
- 公開フラグoffのまま、read-only preflightを実行。`npm run preflight:mcp:pilot -- --remote` は既存exact binding・無効pilot設定が前提で、正規履歴またはその完全な集合に既知の追加名1個を足した履歴だけを受け入れ、どちらでも全アプリスキーマの完全な一致を要求する。未知のmigration、欠落、重複、余分/欠落/変更のあるアプリschemaは拒否する。集計の一致・再審査前に独立grantが作成されないこと・公開経路offを確認。
- 旧writerのrebind/deploy、公式の再審査、MCP/公開Webのpilotはそれぞれ追加の承認と審査が必要。本作業だけで公開を開始しない。stagingで新コードとschema整合、旧consumerの書込互換性、障害対応を確認してから本番writerの切替を別計画とする。静的LPを止めなくても済むようにするが、writer停止時間や無停止運用を事前に保証しない。

## ロールバック

- 異常時はMCP/カタログ公開offを維持し、writer停止状態を確認。公開を許す旧URL直JOINへ戻さない。旧版workerへのrollbackはschema互換性確認済みの版だけを選択し、修正migrationで前進することを優先する。
- bookmarkへのTime Travel復元は、その時点以降の正規書込を失う可能性がある。実行前に復元範囲、停止期間、差分、再処理の要否を運営者が確認・別途承認する。別DBへ切り替えることで帳尻を合わせない。復旧後もfull preflightと公開許諾・停止手段を再確認する。

本番作業・バインディング変更・課金・secret操作はこのPRでは行わない。
