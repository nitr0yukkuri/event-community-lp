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

capacity profile は5/10/20/40/80/160 VUを各30秒ずつ実行する。各VUは1秒待って次の読み取りを行い、各人数段階・routeごとのp95/p99を記録する。5/10 VUは低負荷時の観測、20/40 VUはp95 300ms未満・p99 1秒未満を確認する基準段階、80/160 VUはその基準を超える位置を探すストレス段階として扱う。smokeはHTTPエラー1%未満・check 100%、capacity全体はHTTPエラー1%未満を要求し、20/40 VUの基準超過はCI失敗、80/160 VUの基準超過は限界測定として記録する。k6のVUは同時に実行するスクリプト数で、実ユーザー人数とは一致しない。結果から言えるのはこのローカル条件で基準を通過したVUまでであり、実ユーザー上限やCloudflareの限界ではない。

この結果はローカルNode HTTP bridgeとlocal workerd/D1上のhandler測定であり、Cloudflare edge・本番D1・キャッシュ・無料枠・実ユーザーの容量保証ではない。Site stagingへの実負荷は専用の合成データ環境を確認してから別途実施する。MCPは日次tool quotaとrate limitに従い単発契約試験、Publisher/Ingress/Editor/Gatewayの書込み・認証操作とcronは既存のsynthetic contract testsで扱う。
