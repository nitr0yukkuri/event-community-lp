# コミュニティ共有からイベント候補を作る

この文書は、2026-12-25 UTC 時点の main のコードと staging 設定を基準に、実装・ローカル検証・実運用を区別する。実サービスの有効化状況や掲載許諾は、コードやテストだけでは判断できない。共有対象の許諾は未取得であり、通知・許諾、対象チャンネルと保存方針の確認前に本番で受信しない。[共有境界と事前手順](community-sharing.md)、[編集者の運用](editor.md)、[本番監査](production-audit-2026-12.md) も参照する。

## 構成と公開境界

1. 別リポジトリの event-link-guard には Discord の投稿を確認し、明示された公開 URL を送る連携案がある。Bot の採用・設定・権限・許諾は別途確認が必要。このリポジトリの main に受信側があることは、Bot が稼働中であることを意味しない。
2. `workers/community-ingress/` は既定で無効。専用 HTTPS origin と `/share`、専用 bearer token、guild と許可 channel、rate limit、投稿された URL の `SOURCE_RULES` を検査する。運営者明示allowlistを送信側で検証したことを確認する `ACK_OPERATOR_ONLY_SHARING` も初期無効。通常利用者の投稿は対象外。許可済み送信の本文は従来 `guild_id`, `channel_id`, `url` のみ。別途許諾・明示有効化された場合は任意の `hints`（固定19種類の粗い分類候補）を追加できる。投稿本文・投稿者名・メッセージ ID は受信・保存しない。受信した guild/channel ID は照合に使い、カタログ DB に記録しない。
3. Connpass以外は正規化された URL を候補として D1 に登録し、共有記録として `community_shared_urls` に URL と初回日時を保持する。再送は重複登録しない。受付と公開承認は別で、許可対象は個別イベントを識別できる公式 URL に限る。Connpassの個別URLは共有記録を元に既存APIポーラーが候補を作る（汎用取得待ちとの二重登録を避ける）。
4. `workers/discovery/` の cron は既定で無効。許可された公式 origin と path からのみ、リダイレクトをたどらずサイズ・時間を制限して取得する。現行の汎用抽出は JSON-LD 中の Event を候補にし、ルール分類は提案として扱う。Discordロールヒントが存在する場合も、独立した公式Web分類と非公開レビュー表示で比較するだけで、自動確定しない。公式の参加条件・費用・学生支援など、不明な事項は推測しない。
5. 専用 Editor Worker とローカル CLI/UI で候補を確認し、選択した項目を `promote` すると未公開の REVIEW 版が作られる。編集者が項目別の公式出典と確認日時を入力し、同一 actor・版の確認後に別操作で承認する。承認・公開停止の操作は自動ではない。
6. Web・API・RSS・ICS・MCP はコミュニティ用 `community_events` を使う。公開可能な承認済み版に、対応する公式 URL の共有記録が必要。管理用 `public_events` とコミュニティ公開対象は同義ではない。公開停止後は公開経路から除外する。過去の検索サービスのキャッシュは別途対応する。

受信時に候補登録または共有記録が部分的に失敗しても、共有記録のない版はコミュニティ公開対象にならない。再送後も承認済み版の内容を勝手に更新せず、確認中・却下済みの候補を上書きしない。投稿の編集・削除だけでは、既存の共有記録や公開内容を自動撤回しない。訂正・撤回の受付と管理者による公開停止が必要。

## 候補・取得の上限

- 候補は最大 1,000 件、既定の有効期間は 7 日。期限切れの候補は cron ごとに最大 100 件ずつ削除する。共有 URL 記録の上限は 10,000 件で、記録・証跡の保持期間と削除権限は本番前に決める。
- Discovery は10分ごとの起動で最大3件を処理する。全候補の同時処理は1件、lease は2分、通常の取得試行は最大3回。期限切れ lease を別の処理が取得した後は、古い処理が結果を確定できない。
- Discovery の取得は origin ごとに最低1分間隔、UTC 日あたり最大24件。429 等の待機指定は最大24時間まで反映する。これらは Discovery 用であり、Publisher の手動 refresh や別 Worker と共有する全体上限ではない。
- 失敗済み候補は、最終更新から1時間経過後の再共有で再試行できる。確認中・却下済みの候補に再送で新しい結果を上書きしない。期限切れ後に再共有された候補は、重複・掲載可否の確認が再び必要。
- Worker の HTTP handler は 404 を返し、候補取得処理を外部へ直接公開しない。無効時にも期限切れデータの purge は実行される。

これらは上限であって、最新情報の取得や24時間以内の鮮度を保証しない。ページ変更検知は確認候補を作るもので、公式情報の再確認・承認を代行しない。運営通知は自動送信されず、管理者がキューを確認する。

## 取得元の条件

`SOURCE_RULES` の登録は取得や掲載の許可そのものではない。取得前に提供元の利用条件、頻度、掲載権限、robots 等を個別確認する。認証付き URL・任意リダイレクト・非公開ページを取得しない。初期設定は空である。

- [connpass 利用規約](https://connpass.com/term/)は提供 API 以外のクロール等を禁止しているため、汎用取得は `connpass.com` とそのサブドメインを拒否する。[公式 API](https://help.connpass.com/api/) は申請・キーが必要。個人・コミュニティ向けキーは申請承認済みで、staging Worker の secret に保存している。APIポーラーは既存共有URLだけを対象にし、共有URLが0件の間はリクエストしない。
- [Doorkeeper 公式 API](https://www.doorkeeper.jp/developer/api) はトークン認証を要求し、利用規約に公式イベントページへのリンクや競合サービス等の条件がある。本プロダクトへの適用可否は未確認で、API は未接続。
- [TECH PLAY API の公式発表](https://techplay-x.jp/news/20260805) は主催者グループ向け無料 API を案内している。他者が主催するイベントの取得範囲・利用条件は未確認で、API は未接続。

サイト別の取得アダプターはコードで選択する設計だが、これらの提供元向けの実運用アダプターは有効化していない。自動取得の失敗や構造化データの欠落は、イベントが存在しないことを意味しない。公式ページを手動確認する。

## 管理画面と検証状況

Editor Worker は独立 origin、専用 token、明示的な actor ID と rate limit を要求し、既定で無効。ローカル UI は loopback で動かし、編集者の認証情報をブラウザへ保存しない。公開用サイトへ管理機能を追加しない。候補フォームに表示された値は、必ず公式ページと照合する。表示が空・不整合のときは CLI/JSON で候補値を確認する。

`npm run build` の後に `npm run test:d1` を実行すると、使い捨てのローカル workerd/D1 にマイグレーションを適用し、架空データで候補→審査→承認→Web/API/MCP→公開停止と主要 HTTP 経路を確認できる。これは実 Discord・外部サイト・本番 DB・本番トラフィックの試験ではない。実機スマートフォンでの確認、実イベントの正確性、検索成功率、運営作業時間、引用・流入・実費は別途測定する。

## 再送と耐久性の判断

現行の Bot 連携案は有界なメモリ内キューを使い、キュー満杯・再起動・通信障害等で共有を失い得る。受信前の欠落と、受信後に D1 の候補処理が失敗することは別の問題。URL を再共有するか、許可済みの手動審査経路で対応する。過去投稿の自動バックフィルは行わない。

Cloudflare Queues は耐久処理の候補だが、受信 Worker に届く前の投稿を自動的に復元するものではない。公式の[料金](https://developers.cloudflare.com/queues/platform/pricing/)では Workers Free に1日10,000操作、保存期間24時間が含まれ、通常1メッセージにつき書込・読取・削除の各操作、再試行にも追加操作が必要。既定は[少なくとも1回の配送](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)であり、重複を前提とする。期限切れや送信前の欠落は別途対処が必要。アカウント全体の利用量、保持する識別子、再送・DLQ・停止手順、許諾を確認するまで追加・有効化しない。無料枠内に収まると未測定のまま断定しない。

## Connpass API 定期取得 (2026-12-23)

2026-12-21のconnpassサポートから、申請したイベント共有鯖の情報サイト用途（サーバー定期取得、事前保存、運営者が公式情報を確認・承認したイベントのみ掲載）が承認された。利用者の検索・入力・ボタン操作に応じたAPI呼び出しは行わず、利用者または取得対象を広げる場合は事前に相談する。APIキー受取リンク・キーの値はこの文書、Issue、リポジトリ、ログに保存しない。

Discovery WorkerのConnpass APIポーラーは CONNPASS_API_ENABLED=true で動き、汎用HTML Discoveryの DISCOVERY_ENABLED とは独立する。D1の community_shared_urls から、connpass.comまたは公式グループサブドメインの /event/{id} URLだけを抽出する。キーワード検索や環境変数の固定イベントIDは使わない。共有URLが0件なら、クォータを予約せず、APIにも接続しない。API応答も要求したイベントIDと一致するURLだけを確認待ち候補へ保存する。候補は private REVIEW 状態で、公開には編集者確認・項目別の公式確認・承認に加え、開催回・承認版・公開時刻ごとの明示grantが必要。Connpass HTML取得や自動公開は行わない。

ConnpassポーラーはWorkerの10分ごとの起動ごとにD1から共有URLを読み、D1のprovider limitを唯一の実行タイミング制御として使います。APIリクエストは1時間に1回・UTC日あたり24回までで、cron起動時刻と前回リクエスト時刻のずれで1時間分の取りこぼしを起こしません。D1では新しい共有時刻順に、取込状態が未作成のConnpassイベントIDを最大10,000件から選び、重複を除いて最大100件ずつ対象にします。候補を作成するとイベントID単位の取込状態を保存し、編集者が却下・承認した結果も候補の7日期限を越えて保持します。未判断候補が期限切れで削除された場合は再取得可能になります。APIが要求IDを返さない、候補化できない、または保存先の制約で新しい候補にできない場合、既存の取込状態を保ち、それ以外のIDはRETRY状態で7日間保留してから再確認します。取り込み済み・却下済み・承認済みIDはAPI対象から外れ、同じ候補が定期的に復活しません。Connpass APIは未取込IDを候補化するために使い、既取込候補や公開済みイベントの内容は自動更新しません。イベント内容の更新は既存の編集・公式確認フローで行います。1回のAPI要求は最大100件で自動ページングしません。応答件数が100件または results_available が返却件数を超える場合は partial として記録します。クォータは同じD1内の1時間に1回・UTC日あたり24回です。同一キーを使う他環境や別アプリからの呼び出しとは上限を共有しないため、Connpass APIを有効にするWorkerはstagingの1環境だけにします。

2026-12-25 UTC の staging 確認では、専用 `event-community-discovery-staging` Worker と `event-community-catalog-staging` D1 に migration `0018_connpass_import_state.sql` まで適用済み。Worker version `136f32c1` は100% Readyで、`CONNPASS_API_ENABLED=true`、`DISCOVERY_ENABLED=false`、`CONNPASS_API_KEY` secret、Logs enabledを確認した。共有URLはイベントID `410624` の1件。

06:20:11.457 UTC のAPI試行は `connpass_unavailable_transport` だった。D1はrequest数6、`next_at=2026-12-25T07:20:11.309Z`。共有URLの取込状態と候補はまだない。APIキーはリクエストヘッダーで送信し、例外本文・APIキー・API応答本文はログに残さない。通信例外の安全な分類はtimeout、fetch_type_error、transportで記録し、HTTP 5xxはステータスだけを記録する。次のAPI試行予定は07:20 UTC。

06:49:04 UTC に PR #182 のstaging workflowが version `c7024320-a1de-4a51-9951-850c5e2e5b6f` をデプロイした。Wranglerはmigrationの追加適用なし、Workerのデプロイ成功とcron triggerの反映を報告した。設定は `CONNPASS_API_ENABLED=true`、`DISCOVERY_ENABLED=false`、Logs enabled。

07:20 UTCのAPI試行は `connpass_unavailable_fetch_type_error`。Worker互換日付 `2026-12-09` で `redirect: "error"` を使うには `fetch_redirect_error` が必要で、未対応だと送信前にTypeErrorとなる。PR #186でstaging/example両設定を修正し、07:28:25 UTCにversion `698d028e-ca45-43c6-bddb-3a5f7e3d69bf` をstagingへデプロイした。Wranglerはmigrationの追加適用なしを報告した。

07:20の失敗はHTTP送信前と確認できたため、staging D1の`next_at`だけを07:29:32 UTCへ進め、要求数7は保持した。07:30 UTCの再試行は `connpass_unauthorized`。D1は要求数8、`next_at=2026-12-26T07:30:11.529Z`。この状態はHTTP 401/403のどちらかで、現在のログ分類では区別しない。共有URLのイベントID `410624` は取込状態と候補がともに0件。`CONNPASS_API_KEY` secretの登録は確認したが、値は読み出していないため、発行メールの値と一致するかは未確認。API成功はまだ確認できていない。


## ロールヒント・Connpass候補の互換性

Migration 0019は候補用の短期ヒントを追加する。公開データ・既存分類は書き換えない。承認前の公式ルール分類と候補ヒントの一致・競合を管理画面に表示し、最終入力・出典確認・承認は変更しない。既存のConnpass汎用候補が公式API取込を妨げる場合は、同じ共有済みURLで、未審査のDETECTEDまたはunsupported FAILED、期限内、既存審査項目なしの場合だけ、API応答からREVIEWへ移行する。審査済み・却下・承認・処理中は上書きしない。詳細は [ロール付き分類候補](community-role-classification.md) を参照。
