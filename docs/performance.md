# 性能評価と改善の進め方

関連: #79、#4、#6、#12、#29、#46、#58、#61、#71。

## 原則
- 静的LPと動的カタログは分けて測る。Workers Static Assetsの公開だけでは動的APIが稼働したとは言えない。
- 合成データだけを使用し、公開承認・版管理・公開停止の境界は変更しない。
- ローカルworkerdの計測値は本番D1のレイテンシ・課金・容量の保証ではない。欠損メタデータはnullとして扱う。
- 実測値を得るまでは性能改善済みと主張しない。

## D1検索ベースライン
Node 22でリポジトリルートから実行する。Wranglerの既存ローカル設定と一時ディレクトリを使い、実際のcatalog APIで合成イベントを登録・確認・承認する。リモートD1にはアクセスしない。

```sh
npm ci
PERF_ROWS=100,1000 PERF_REPEATS=20 node perf/d1-baseline.mjs > baseline.log
# 追加検証: PERF_ROWS=100,1000,10000（登録に時間がかかる）
```

8種類の検索をwarmup後に測定し、p50/p95、返却件数、取得可能なrows_read、DB duration、EXPLAIN QUERY PLANをJSON行として記録する。CIは12件・各3回の機能確認のみであり、性能閾値の合否判定ではない。登録時間・並列負荷は計測対象外。合成データは限定的な分布のため、地域・支援情報・履歴量の多いデータは今後追加する。

## HTTP負荷試験
k6をローカルにインストールし、静的LPの場合は別端末で npm run build と npm run preview -- --host 127.0.0.1 を実行する。

```sh
k6 run perf/http.k6.js
PERF_PROFILE=load k6 run --summary-export=static-summary.json perf/http.k6.js
```

動的カタログはローカルPages/Workers等をD1付きで起動し、実際にAPIが200を返す状態で実行する。

```sh
PERF_MODE=catalog PERF_ORIGIN=http://127.0.0.1:8788 k6 run perf/http.k6.js
```

HTTP応答のステータスと契約、ルート別p95/p99、失敗率を検証する。暫定閾値: p95 300ms、p99 1秒、失敗率1%未満、契約チェック100%。smokeは少数試行のため統計的評価には不十分。loadは最大10 VUまで。より高い負荷は容量・予算・許諾を確認後に別途設計する。外部サイトへのリダイレクトは禁止。明示的に許可されたstagingだけ、PERF_STAGING_ORIGINとPERF_ORIGINに同じHTTPS originを設定する。本番には実行しない。機密情報や本番DBを使用しない。

## 次の計測
- 同一コミット・データ分布・環境で比較し、実行SHA、日時、端末、Node/Wrangler/k6のバージョン、試行回数を記録する。
- D1のJSON検索と索引を実行計画・rows_readで評価する。必要な場合にのみRead Modelを追加する。
- WASMの転送量、初回GPU準備時間、フレーム時間、LCP/INP/CLS、低性能端末・省電力時の挙動を測る。
- Cloudflareの実測CPU・エラー率・D1 rows_read・鮮度・検索成功率を監視する。公開停止とキャッシュ失効を検証してからキャッシュを導入する。
- MCPのDO待機時間と検索ごとのコスト、収集処理の滞留時間を別途測定する。

本番へのデプロイ・負荷試験・性能改善の適用はこの基盤PRの範囲外。

## Read Model 比較実験
PERF_COMPARE=1 を指定すると、同一の一時D1で公開ビューを複製して検索用索引・タグ表を作り、取得行と順序の完全一致を検証してからSQLのみの交互計測を行う。現在のクエリと候補クエリのp95・rows_read・実行計画を別々に記録する。これは実験用スナップショットであり、公開停止や更新と同期する本番Read Modelではない。本番へ適用しない。通常CIは12件のsmokeに加え、100/1000件の比較ジョブを実行する。手動起動ではfullを選択すると比較ジョブも実行する。
## GPU
一度に未完了GPUフレームは最大1件とし、完了待ちが続く場合は描画解像度を下げる。初回準備時間をPerformanceEntryに記録する。実機のGPU成功率・画質・消費電力は未検証。ブラウザのローカル計測はLCP候補・CLS概算・HTTP転送量のラボ観測であり、INPやフィールドp75ではない。

既定のブラウザ計測は省モーション設定で実行し、GPUを起動しない。WebGPU対応ブラウザ・環境でGPU準備時間を計測するときは、ローカルサーバー起動後に `PERF_GPU=1 node perf/browser-baseline.mjs` を実行する。結果の `gpu_mode` が `requested` でも、`renderer` が `webgpu` でない場合は未計測であり、`gpu_ready_ms: null` を成功時間として扱わない。


## Site API k6（ローカル合成データ）

Performance baseline workflow に、Site の読み取りルートを同時に測るジョブを追加する。使い捨てのlocal D1へ100件の合成イベントを登録・承認し、Site Workerの同じroute handlerをloopback HTTP bridgeから呼ぶ。対象は summary/list/filter/page/detail、一覧・カテゴリ・詳細HTML、RSS/ICS/sitemap、合成KVの人数snapshot。外部サイト、Connpass、Discord、remote D1には接続しない。

capacity profile は5/10/20/40/80/160 VUを各30秒ずつ実行する。各VUは1秒待って次の読み取りを行い、各人数段階・routeごとのp95/p99を記録する。5/10 VUは低負荷時の観測、20/40 VUはp95 300ms未満・p99 1秒未満を確認する基準段階、80/160 VUはその基準を超える位置を探すストレス段階として扱う。smokeはHTTPエラー1%未満・check 100%、20/40 VUはルート別p95 300ms未満・p99 1秒未満とHTTPエラー1%未満をCI基準にする。80/160 VUはレイテンシ・エラーの限界測定として記録し、全体失敗率には混ぜない。k6のVUは同時に実行するスクリプト数で、実ユーザー人数とは一致しない。結果から言えるのはこのローカル条件で基準を通過したVUまでであり、実ユーザー上限やCloudflareの限界ではない。

この結果はローカルNode HTTP bridgeとlocal workerd/D1上のhandler測定であり、Cloudflare edge・本番D1・キャッシュ・無料枠・実ユーザーの容量保証ではない。Site stagingへの実負荷は専用の合成データ環境を確認してから別途実施する。MCPは日次tool quotaとrate limitに従い単発契約試験、Publisher/Ingress/Editor/Gatewayの書込み・認証操作とcronは既存のsynthetic contract testsで扱う。

## 500 VU と Grafana（ローカル合成データ）

`users500` は500個のk6仮想ユーザーを120秒維持し、各VUがレスポンス後に10秒待ってから次を読みます。目安は約50リクエスト/秒です。これは「500人が同時にアクセス」した実測ではなく、500個のスクリプトが動く負荷モデルです。各VUは一度に1リクエストだけ送ります。閾値はルート別p95 750ms未満・p99 1.5秒未満。超過してもCIを失敗させず、500 VUモデルの計測結果として記録します。20/40 VUの既存基準とHTTPエラー率の判定は維持します。

`PERF_METRICS=true` はローカル合成API fixtureでのみ設定します。Site handlerの既存計測からWorker handler時間・D1時間・呼び出し回数・読み取り行数・メタデータ完全性を取得し、合成APIのレスポンスヘッダーを経由してk6のカスタムメトリクスに渡します。これらのヘッダーは一時HTTP bridgeだけが付け、Site Workerの通常公開ルートには追加しません。SQL、バインド値、イベントURL、slug、利用者情報は記録しません。`first()`/`raw()`/`batch()`などで行数や時間を取れない場合、完全性を未計測として扱います。

Performance baseline workflowは同じローカル試験IDでk6メトリクスを使い捨てPrometheusへremote-writeし、serverログ・k6 summary JSONと合わせてCI artifactへ保存します。Grafana dashboard JSONはこのPrometheusメトリクスを読みます。手元でダッシュボードを見る場合、Dockerを使い次を実行します。

```sh
docker compose -f perf/grafana/docker-compose.yml up -d
```

Grafanaは `http://127.0.0.1:3000`、Prometheusは `http://127.0.0.1:9090` でローカルホストにだけ公開します。Grafanaの初期ログインは `admin / change-me-local` です。最初にパスワードを変更してください。Grafana Cloudや外部Prometheusへの送信、実環境への負荷は行いません。CIで収集したPrometheusデータはCI runnerの一時領域にあり、ローカルGrafanaへ自動転送されません。Grafana Cloudで継続的に見るには利用者が接続したPrometheus remote-write先と認証情報が必要です。こちらでは認証情報を設定していません。

### Grafana Cloudへ送る場合（明示的な手動実行のみ）

ChatGPTのGrafana MCP OAuth接続は、k6のremote-write認証には使えません。Grafana Cloud PortalのPrometheus/Metrics接続情報からremote-write URLとinstance IDを取得し、`metrics:write` だけを許可したAccess Policy tokenを作ります。トークンをリポジトリへ保存したり、コマンド引数へ書いたりしないでください。

Node依存関係を `npm ci` で入れ、Bash環境（WSLなど）にk6 0.57.0以上を用意して実行します。URLとinstance IDはGrafana CloudのPrometheus card detailsから取得します。トークンはシェルの環境変数としてのみ読み込んでください。

```sh
export K6_PROMETHEUS_RW_SERVER_URL='https://<grafana-cloud-metrics-host>.grafana.net/api/prom/push'
export K6_PROMETHEUS_RW_USERNAME='<metrics-instance-id>'
read -rs -p 'Grafana metrics:write token: ' K6_PROMETHEUS_RW_PASSWORD
export K6_PROMETHEUS_RW_PASSWORD
printf '\n'

PERF_SEND_TO_GRAFANA_CLOUD=true PERF_PROFILE=smoke \
  bash perf/grafana/run-cloud-test.sh

# 500 VUを1回だけ送るとき（120秒、約50 req/s）
PERF_SEND_TO_GRAFANA_CLOUD=true PERF_PROFILE=users500 PERF_CONFIRM_500_VU=yes \
  bash perf/grafana/run-cloud-test.sh

unset K6_PROMETHEUS_RW_PASSWORD
```

このスクリプトは合成イベント100件を作るローカルSite APIだけへアクセスします。Grafana Cloudへの送信は明示フラグ、HTTPSのGrafana Cloud endpoint、metrics:write tokenをすべて要求します。既定は小さいsmokeです。500 VUモデルは別途 `PERF_PROFILE=users500 PERF_CONFIRM_500_VU=yes` の指定がないと開始しません。これは120秒の約50 req/sの合成負荷をローカルAPIへ送信し、計測メトリクスだけをGrafana Cloudへ保存します。production/stagingへはリクエストしません。

このリモート送信はメトリクス使用量を消費します。CIは引き続き使い捨てPrometheusだけを使い、Grafana Cloudへ自動送信しません。送信前に利用枠を確認してください。ダッシュボードJSONをGrafana Cloudへインポートする場合、Prometheus datasourceをCloud側のmetrics datasourceへ割り当てます。


ダッシュボードの見方：

- HTTP p95/p99が悪くWorker時間が低い場合、bridge/Nodeの待ち行列か負荷生成runnerが先に詰まった可能性があります。
- Worker時間が高くD1時間が低い場合、D1以外のWorker処理が候補です。HTML生成、JSONシリアライズ、ルート処理を個別にprofileします。
- D1時間と読み取り行数が同時に増える場合、クエリ計画・索引・読み取り件数を調べます。
- D1呼び出し回数だけが多い場合、ルートごとのDB往復回数を調べます。
- すべてのルートが同時に悪化する場合、Node runnerやlocal workerd/SQLiteのCPU・I/Oを確認します。ローカル試験だけでCloudflare本番のボトルネックとは断定しません。
- メタデータ完全性が1未満のルートでは、D1時間・rows_readの値が一部欠けている可能性があります。

この測定は合成イベント100件、ローカルNode bridge、local workerd/D1、k6 runnerを通したものです。Cloudflare edge・本番D1・キャッシュ・実ユーザーの上限や無料枠消費を証明しません。Staging/本番の負荷試験はこのローカル結果と混同せず、環境所有者の許可・合成データ・明示したリクエスト予算を用意した後に別途行います。

## ローカルbridgeの診断（明示的な計測のみ）

合成Site APIの `PERF_METRICS=true` とリクエストの `X-Perf-Metrics: true` が両方有効な場合だけ、ローカルNode bridgeの処理時間（リクエスト組み立てから応答送信直前まで）、response bodyをBufferへ読み込む時間、bodyのBufferバイト数を計測する。転送・待ち行列や本番Cloudflare edge時間は含まない。Worker/D1計測が無い場合はbridge計測も有効値として出さない。既存のcapacity profileでは今回追加したNode bridge計測用の時計を一度も読まず、追加bridge計測レスポンスヘッダーも送らない。既存のWorker/webアダプター（`workers/web/index.mjs`）のタイミング取得等は今回変更していない。これはシステム全体の時計取得がゼロという意味ではない（`node --test perf/local-site-api-bridge.test.mjs` で確認）。

診断プロファイルではローカルPrometheusへHTTP/Worker/D1/bridge/body/bytesのp50/p95/p99を保存し、Grafanaで比較する。capacity profileの既存p95/p99出力は変更しない。bodyサイズは転送時の圧縮やHTTPヘッダーを含まない。bridge/body/bytesの3値がすべて妥当なレスポンスだけを共通の観測母数にし、各route/scenarioで観測件数と欠損件数（timeout等を含む）を記録する。HTTP p95・エラー率は全リクエストを含むため、bridge p95との母数が異なる。欠損率が高ければtailの原因を断定しない。Grafanaの観測・欠損件数は試験IDの累積値で、全試験時間を表示範囲に選んで確認する。CIは500 VU summary JSONにp99/countを残し、その診断のroute/scenario別HTTP総数・bridge観測数・欠損数をPrometheusから3つのJSON artifactに保存する。HTTP総数と観測+欠損の合計が不一致なら、その差も未観測として扱う（途中中断等）。欠損を成功扱いにしない。Node bridge計測が小さくHTTP時間が大きい場合は、待ち行列や負荷生成runnerなど追加調査が必要であり、差分を即CPU・D1・ネットワークの原因と断定しない。20/40 VUの必須ゲートと500 VUの診断扱いは従来通りであり、本番stagingへの負荷・Grafana Cloudへの自動送信は行わない。

比較は同じNode/k6バージョン・CPU割当・合成100件・同じリクエスト順序/待機時間で、未変更mainと変更版を交互に実行し、複数回のp95/p99と失敗率を比較する。異なるGitHub runnerの単発結果や500 VUの計測有無を混在させず、runner差とコードの回帰を区別する。単体テストは追加Node bridge時計・追加bridgeヘッダーの無効性を保証するが、実測レイテンシの同一性は保証しない。

## ネイティブ Site Worker のローカル比較（独立した診断）

Node の `getPlatformProxy` 経由のローカル試験は、Site Worker 内での実行と異なり、ローカル D1 とのプロキシ通信・Node 側待ち時間を含む。どちらが遅いかを切り分けるため、`Performance native comparison (local diagnostic)` を追加する。既存 `Performance baseline (local)` の Node bridge・20/40 VU 必須ゲート・500 VU 診断・閾値は変更しない。

```sh
npm ci --no-audit --no-fund
PERF_NATIVE_REPORT=/tmp/site-native-comparison.json node perf/native-site-comparison.mjs
```

比較はローカル合成100イベントを1回だけ登録・確認・承認し、`127.0.0.1:8788` で A=既存Node HTTP bridge と B=Miniflare/workerd 内の実際のSite Workerを順次起動する。同じ一時D1を使い、各モード終了を確認してから次を起動する。通常の `site-api.k6.js` と同じ16ルートで、ABBAの順、各20/40並列×3回、レスポンス後1秒待機、最大816リクエスト（時間測定720＋全ルートwarmup64＋単発診断32）。これは短い比較試験で、既存の30秒stageとは異なる。異なるrunnerの数字をそのまま比較せず、同じfixture内の反復を読む。

各roundのwarmupで同一fixtureの件数・slug・全16ルートのstatus/Content-Type/bodyバイト数/本文hash（合成member snapshotのruntime timestampのみ正規化）を照合する。測定中もstatus/レスポンス契約とbyte長を確認。通常の比較は計測ヘッダーなし。別の単発診断要求でD1 calls/rows_read/meta.durationとmetadata完全性、Node bridgeの既存時間やnativeのhandler計測値を取得する。metadataが欠けている場合、取得できた値だけを部分値と明記する。D1 meta時間はSQL等の観測部分であってプロキシの待ち・IPC全体ではない。追加実行器はstage境界でNode manager/clientのCPU・event loop・GC、取得可能なLinuxのworkerd/NodeプロセスCPU/RSSを記録する。nativeのNode manager event loopをworkerd内部のevent loopと解釈しない。

JSON/Markdown artifactで全体・route別の成功/失敗・p50/p95/p99・TTFB・byte長と診断metadata・ローカルプロセス観測を確認できる。短い性能観測であり新たなレイテンシ閾値を設けない。HTTPエラーは観測として記録し、同一データのwarmupや正常応答契約が一致しないときは比較自体を無効にする。CIは比較ハーネス変更時または手動実行時のみ。500 VU負荷を新しいワークフローに追加しない。本番/staging/実データ・Grafana Cloudへ通信しない。

次のDB改善は別段階。新しいfacet/地域/学生支援・締切sort・一致なしを含め、合成1,000/10,000件の `perf/shared-url-baseline.mjs` 比較に対象クエリとEXPLAIN・rows_readを追加して調べる。現行の開催回・承認版・公開時刻単位のgrant、独立公式情報の出典証拠・失効/撤回、公開停止を守る索引やRead Modelだけを検討する。旧URLのみの公開viewへの切り戻しは行わない。ローカルのnative/bridge CPU・遅延差からCloudflare本番DBの原因や無料枠内運用を断定しない。


## Discordの5件表示に合わせた公開APIのwindow

現行grant/独立出典制約を持つ `community_events`、合成100/1000件、各5回、ローカルworkerd/D1で、従来の31取得（表示30＋次ページ判定1）と6取得（表示5＋判定1）を比較した。対象base `09d8c1d` と同一の repository/migration blob。次のコマンドは旧URLのみの実験viewを使用しない。

```sh
PERF_ROWS=100,1000 PERF_REPEATS=5 PERF_COMPACT_WINDOWS=1 node perf/shared-url-baseline.mjs
```

| 1000合成件の条件 | 31取得 rows_read p95 | 6取得 rows_read p95 |
|---|---:|---:|
| 一覧・先頭 | 441 | 90 |
| タグ・先頭 | 494 | 104 |
| 締切順 | 11112 | 11022 |
| 一致なし | 2001 | 2001 |
| offset270 | 3951 | 3600 |

100件では一覧415→90、タグ477→102。1000件時の先頭windowの1,000検索相当は一覧441,000→90,000、タグ494,000→104,000 rows_read（同じsyntheticクエリの単純換算で実際の請求額ではない）。1000件でoffset5の6取得は168、offset25の6取得は441。締切順・一致なし・深いページの全走査は別課題であり、全ルートに改善が及ぶとは言えない。先頭一覧 p95 24.0→12.36ms、タグ 11.73→7.62ms は5回だけのローカル観測で、負荷時・本番レイテンシの保証ではない。

`GET /api/events?window=1..6&page=1..1000` は従来と同じページ内のoffsetで単一SQLを発行する。window無しのWeb/API/MCP契約は変更なし。新Publisherはwindow付き応答のみ採用、旧Siteへの再試行なし。公開grant・撤回・no-storeは維持し、Site→Publisherの順で導入する。本番・実データの計測ではない。

## Native Workerd の全負荷プロファイル（追加の独立ゲート）

従来の Node HTTP bridge の CI は変更しない。追加の `Performance native capacity (local)` は、実際の Site Worker を同じローカル Miniflare/workerd 内で直接 listen させ、同じ `perf/site-api.k6.js` の 16 routes・100 public synthetic events・1秒think time・5/10/20/40/80/160 VU 各30秒（5秒間隔）を使う。旧 bridge の容量試験と同一の20/40 VU各route p95<300ms / p99<1000ms・HTTPエラー率<1%を必須とし、nativeの成功応答契約も20/40 VUでチェックする。80/160 VUは既存のstress観測のまま。500 VU/10秒think time/120秒は手動実行時のみ追加のnative観測として実行可能（旧bridgeの500 VU試験は従来通り）。本番へ負荷を送らない。

性能計測用のfixtureと切り離して、別の一時DBにおいて未承認・承認済でも開催回grantのないイベントが一覧/詳細/feed/sitemapから見えず、明示grant後のみ見え、revoke後は再度見えないことをnative HTTPで確認する。性能fixtureは従来と同じ100件（全件明示grant済）を一度だけseedし、bridgeを終了後nativeを起動、各16ルートのstatus/Content-Type/bytes/body fingerprintを照合する。検索件数、存在しない詳細404、書込method405、通常応答への計測ヘッダー漏出なしも確認。native diagnosticにはWorker/D1観測値だけを記録し、存在しないNode bridge時間を捏造しない。合成DBのみ、remote bindingsなし、既存のlocalhost限定、独立workflowにsecretなし。

k6 JSONは20/40 VUの30秒stage・1秒think timeに対して、1 VUあたり約30回の半数である15回以上（合計300/600件、各16 routeは最低18/37件）を保守的な完了確認条件とする。境界を含む上限31回/VU、min≤p50≤p95≤p99≤max、p95/p99値と閾値の合否、HTTP失敗rateとtrue count/総サンプル数の整合、route総数とcheck数の一致を確認する。欠損・閾値不合格はworkflowの失敗。k6のexit99は高負荷stageにも発生し得るため、JSONにより20/40 VU必須stageを明示的に判定する。変更したい場合は別途評価とレビューが必要で、旧bridgeが失敗したときにnative成功で上書きする仕組みは設けない。

同じマシンでの切り分け（2027-01-01、Node22.24.0 / k6 0.57.0 / 9 vCPUクラウド環境、100件合成、CIのPrometheus remote-writeなし）：

|対象|20 VU 最大route p95|40 VU 最大route p95|20/40 VU HTTP失敗|全6段階 HTTP失敗|
|---|---:|---:|---:|---:|
|base `7a4ed1b` bridge|286.9ms|497.5ms (14/16 route不合格)|0|285/5881|
|ingress-only head `a768612` bridge|239.3ms|297.4ms (全合格)|0|130/5816|
|base `7a4ed1b` native|95.6ms|155.4ms (全合格)|0|0/8049|

旧main自体でbridgeの容量不合格が再現し、read pathに変更のないheadでは逆の結果だった。さらに、同じfixtureをABBA順で比較した既存の短い診断（816/816 requests、warm fingerprint一致、HTTP/contract失敗0）では40 VU p95がbridge 1207.5/1179.0ms、native 236.6/198.7ms、Node manager event-loop delay p95が171.7/120.7ms対10.4/10.2ms、driver p99約12msとsocket待ちp95約2–3msは同程度だった。D1の報告meta.durationはproxy待ちを含まず、CPU/待ち行列の厳密な内訳や本番の性能はこれだけで断定しない。

500 VU bridge観測はbase 242/5389 timeout (4.49%、HTTP p95 4633ms)、head 410/5215 timeout (7.86%、HTTP p95 4999.8ms)、成功応答のD1 meta p95は両2ms。500 VUは別負荷モデル・観測扱いであり、20/40 VUと混同しない。少数のローカル実測から本番500人対応やSLOを保証しない。
Nativeの全500 VU観測は6000/6000 HTTP成功、18000/18000 checks成功、HTTP p95 2690.9ms / p99 2769.4ms（全16 routeで750/1500ms目標未達）、Worker handler p95 1732.1ms / D1 meta p95 2ms。nativeでtimeoutが消えたが、500 VU latency SLOを満たしたわけではない。nativeを含め追加観測はボトルネック切分け用、旧bridge CIもそのまま残す。
