# 公開準備の調査記録（2026-12-14）

## この記録について

確認対象は、2026-12-14時点のmainの実装、README、関連PRとCIです。Cloudflareの一部メタデータと公開URLについて、2026-12-13 UTCの読み取り結果も記録します。実データの内容は閲覧・公開していません。Discord掲載許諾を確認できる資料は未確認です。静的ビルド変数、外部計測プロパティ、別アカウントの状態は確認していません。

## 現在の実装

| 項目 | mainで確認したこと | まだ確認できていないこと |
| --- | --- | --- |
| ホームの表示 | [#99](https://github.com/nitr0yukkuri/event-community-lp/pull/99) で未承認の仮イベント一覧を削除。[#103](https://github.com/nitr0yukkuri/event-community-lp/pull/103) で参加人数表示とホームからの人数API取得を削除。人数API・KV・定期更新Workerは別経路として維持。 | 本番サイトへの反映。なお、noindex はアクセス制御ではない。 |
| Discord共有と公式情報取得 | [#98](https://github.com/nitr0yukkuri/event-community-lp/pull/98) で、汎用クローラーによる connpass 取得をリクエスト送信前に拒否する。 | DiscordチャンネルのWeb掲載許諾、Bot/Workerの本番設定、受信から審査・公開までのstaging通し確認。 |
| connpass連携 | 公式APIを使う場合はAPIキーの申請が必要。非APIのクローリングは禁止されている。現状、このAPIは未接続。 | APIの利用申請・承認と、承認後の利用条件・上限に沿った実装。 [公式利用規約](https://connpass.com/term/)、[公式APIガイド](https://help.connpass.com/api/) |
| D1のURL照合 | [#95](https://github.com/nitr0yukkuri/event-community-lp/pull/95) で索引を使う照合方法を追加。[#97](https://github.com/nitr0yukkuri/event-community-lp/pull/97) で合成データによるローカル比較を追加。 | migration `0016` のstaging/本番適用、実データでの性能、CPU・同時実行・課金。ローカル測定だけでは本番の費用や速度は分からない。 |
| ローカル性能測定 | [#105](https://github.com/nitr0yukkuri/event-community-lp/pull/105) で計測ログの種別を修正し、合成1万件の比較を記録。CIでWeb計測ログも確認する。 | 本番速度・費用・実データでの動作は未確認。 |
| アクセス計測 | [#96](https://github.com/nitr0yukkuri/event-community-lp/pull/96) で任意計測を追加。[#104](https://github.com/nitr0yukkuri/event-community-lp/pull/104) でSearch Consoleタグを修正し、GA4は有効なIDと運営者の設定確認フラグがそろう場合だけ読み込む。CSPはタグ挿入時だけ拡張。 | リポジトリ上のID既定値と、確認した動的Worker版のGA4・Cloudflare計測IDは空。静的ビルド、Search Consoleプロパティ、実通信・収集内容は未確認。 |
| 管理画面の候補確認 | [#101](https://github.com/nitr0yukkuri/event-community-lp/pull/101) は審査用JSONを作るだけで、外部送信・承認・公開を行わない。 | 実運用の審査フロー、権限、操作記録、stagingでの確認。 |
| 検索条件 | [#102](https://github.com/nitr0yukkuri/event-community-lp/pull/102) で日本時間の週末・月の期間に対応。[#106](https://github.com/nitr0yukkuri/event-community-lp/pull/106) でWeb・API・自然言語・MCPに宿泊費支援条件を追加。支援・資格・期限を組み合わせる場合、同じ個別制度で確認された条件だけに一致する。 | 実データの条件抽出精度、利用者の検索成功率、掲載データの充足度。 |
| 検索意図の評価 | [#82](https://github.com/nitr0yukkuri/event-community-lp/pull/82) と [#93](https://github.com/nitr0yukkuri/event-community-lp/pull/93) に合成質問データとオフライン評価の補助を追加。 | 人が確認した独立評価セット、実ユーザーによる品質、実利用時の費用と応答時間。 |

## Cloudflareと公開URLの読み取り確認（2026-12-13 UTC）

- サイトWorkerの2026-12-13 17:22 UTCに作成されたデプロイ版 `be7153f8` は、対象D1と人数KVに接続され、カタログ・自然言語検索・インデックス・支援レポートの実行時フラグはfalseだった。この版のGA4とCloudflare計測IDは空だった。別版、静的ビルド変数や外部サービスの設定は確認していない。
- 対象D1のメタデータは17テーブルと、直近24時間の読取・書込行数0を報告した。照会時点の値であり、マイグレーション履歴、保存データの有無、将来の費用や復旧を証明しない。リモートDBへのSQLは実行していない。
- 人数更新WorkerとKVの存在を確認した。確認したCloudflareアカウントでは、設定例に記載されたIngress、Discovery、Editor、MCP、PublisherのWorker名を見つけられなかった。別名・別アカウントの有無は未確認。
- リポジトリに記載された [公開URL](https://techsaba.pages.dev/) は、PR #107の読み取り記録では通常のGETでHTTP 200、HTMLにnoindexがあり、仮一覧と人数表示は検出されなかった。このURLが確認したWorkerの配信先と同じか、また検索エンジン側の索引やレポートは未確認。

## 公開前に確認すること

1. **掲載許諾とデータの扱い:** Discordの対象チャンネル、共有URL、公式ページの情報をWebへ掲載する許諾を記録する。訂正・削除の窓口と保持期間も決める。
2. **stagingの通し確認:** 許可されたテスト環境で、Discord投稿、候補受信、重複・再送、運営者の審査、Web/API/RSS/ICSへの反映、掲載停止まで確認する。
3. **Cloudflare本番設定:** Worker、D1、KV、Secrets、migration `0016`、公開フラグ、監視、バックアップからの復旧、障害時の停止方法を確認する。リポジトリの既定値だけでは本番アカウントの設定状態は分からない。
4. **取得元ごとの利用条件:** connpassの一般取得は無効のままにし、公式APIは申請・承認と現行の条件を確認してから接続する。他の取得元も個別に利用条件を確認する。
5. **計測を始める場合:** 利用者への説明とプライバシー表示、プロパティとIDを確認する。GA4は外部クリック・サイト内検索の自動計測を無効にして他の自動イベントも確認した後、設定確認フラグを有効にする。フラグはGoogle側の設定を強制しないため、stagingで実際の通信と記録内容も確かめる。

## まだ測れていない成果

実ユーザーの検索成功率、イベントの鮮度・誤掲載率、公式ページへの遷移、Discord参加への効果、検索エンジンの順位やAI回答での引用、スマートフォン実機での使いやすさ、月額費用は未測定です。

[ローカル性能の再現手順](performance-local.md)は合成データでの比較用です。本番の速度、D1請求額、無料枠内で運用できるかの証明にはなりません。
