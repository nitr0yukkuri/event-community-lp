# 初回性能計測結果（2026-12-10）
対象: 2f954e5985e773062f2c50109c4eba6674f234d8、[CI run 48483598730](https://github.com/nitr0yukkuri/event-community-lp/actions/runs/48483598730)。GitHub Actions Ubuntu 24.04、Node 22、ローカルworkerd、12件の合成イベント、各3回。行の同一性と順序は全8ケース一致。スモーク試験のため性能改善の一般化は不可。

| ケース | 現行 rows_read p95 | 実験Read Model rows_read p95 | 現行SQL p95 ms | 実験SQL p95 ms |
|---|---:|---:|---:|---:|
| 開催予定 | 60 | 24 | 6.76 | 5.77 |
| カテゴリ | 31 | 13 | 6.66 | 5.42 |
| タグ | 42 | 30 | 7.21 | 5.06 |
| キーワード | 42 | 24 | 8.27 | 8.14 |
| 一致なし | 25 | 24 | 5.44 | 7.84 |
| 複合 | 31 | 19 | 7.09 | 5.11 |
| 締切順 | 60 | 36 | 5.40 | 7.76 |
| 深いページ（結果0件） | 60 | 24 | 4.82 | 7.80 |

現行は公開ビューのJOINと一時B-treeを使用。実験では開催日・カテゴリの索引、タグ表のcovering indexが確認できた。全ケースでrows_readは減ったが、応答時間は一致なし・締切順・深いページで悪化している。従って本番の検索モデルを切り替えない。100/1000件と多様なデータ・並行負荷、更新/公開停止の整合性検証を追加の判断材料とする。

## 静的LPのローカルスモーク
k6 1 VU、6リクエスト、HTTP失敗0、p95 1.60ms。ブラウザはreduced-motionの静的モード、LCP候補はdesktop 112ms、mobile 64ms、CLS単純合計0、転送量観測8239 bytes（どちらも同値）。INP、GPU実機、CDN、本番のRUM値は測定していない。数値はCIローカル環境に限定される。

## 2027-01-02 — ホームの最新3件表示（既存compact APIの再利用）

対象main `1069fcd10c5ccfc05a58b95ffc0946fa09a7c094`、Linux cloud、Node 24.24.0、Wrangler 4.171.0、ローカルworkerd/D1のみ。本番カタログは無効のため、この改善は公開準備の費用・性能対策であり、現在の公開LPの改善実測ではない。

### 実際の既存APIをA/B比較

`perf/local-site-api-fixture.mjs` の `createLocalFixture(100, {country: 'JP'})` で版承認・共有・grant済みの合成イベントを100件用意。 `fixtureSiteEnv` と `handleSite` を使い、同一fixtureで各40回warm、A/Bの順番を交互に入れ替えて比較。実際のレスポンスをtextとして読み終えるまでを計測した（Nodeローカルアダプター経由のwall time、HTTP回線・本番Worker CPUではない）。D1計測は別の1回のprobeで実行し、集計の `first()` の代わりに同SQLの `all()` を使ってmetaを取得し1行目を返す。結果の先頭3件はdeepEqualで確認。圧縮サイズは同じJSONをNode zlibの既定設定で圧縮した値（実際のCDN転送量ではない）。

| 100件 | summary（旧ホーム） | compact window=1（新ホーム） |
| --- | ---: | ---: |
| D1 calls | 2 | 1 |
| D1 rows_read | 1,051 | 90 |
| D1 rows_written | 0 | 0 |
| wall p50 | 38.48 ms | 18.73 ms |
| wall p95 | 58.33 ms | 35.02 ms |
| JSON bytes | 4,756 | 7,818 |
| gzip bytes | 1,019 | 1,151 |
| Brotli bytes | 761 | 841 |

読取91.4%減、gzip差分132B。compactは5件（plus1の判定用読み出し）、ホームは既存どおり先頭3件だけ表示。既存APIの既定のupcoming・date・公開grant境界を変更せず、summary契約や他利用者、no-store、公開フラグも変更しない。

別の100/1,000件・各20回の診断では、1,000件のsummaryは10,051 rows_read、同じ先頭3件を既存repositoryのlist(limit=3)で求めると51 rows_read（結果一致）。後者は直接repository呼出しで時間の測定範囲が違うため、APIのp95改善値とはしない。1,000件のcompact HTTP応答・rows_readはこの回で未測定。目的のためだけに新endpointを追加する必要はない。

### 次の測定と制約

同1,000件の診断で、deadline順11,116 rows_read、RSS13,000、sitemap9,051、通常list441、detail34。すべて読み取り側の書き込み0。次はまず利用頻度と本番実測の分離、deadline順の索引比較（旧CTE案は未採用）、フィード/サイトマップの生成・呼ばれ方を確認。公開停止に追従できないキャッシュは導入しない。

Cloudflareの[D1料金表](https://developers.cloudflare.com/d1/platform/pricing/)はFreeで日次500万行読取、10万行書込を記載。[Workers制限](https://developers.cloudflare.com/workers/platform/limits/)はFreeで日次10万リクエスト、CPU 10msを記載（2027-01-02確認）。他リソースとの共有、本番rows/CPU、field CWV、費用は未測定。ローカルwall timeはCPU値ではない。
