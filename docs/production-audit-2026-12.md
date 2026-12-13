# 公開準備の調査記録（2026-12-13時点）

この記録は main `0c8e94d9` とその時点の未マージPRを対象にした途中経過です。調査は継続中で、網羅的なセキュリティ保証、実環境の稼働証明、公開承認ではありません。掲載許諾は未取得です。後続の main、PR、設定変更で状況は変わります。

## P0〜P3 と公開判断

| 優先度 | 観測した問題・必要な作業 | 証拠・状態 |
| --- | --- | --- |
| P0 | 以前のホームはカタログ無効かつnoindex時に承認・Discord共有の証跡がない仮イベントを表示していた。noindexはアクセス制御ではない | [#99](https://github.com/nitr0yukkuri/event-community-lp/pull/99) でmainから削除済み。実サイトへの反映状態は未確認 |
| P0 | 対象DiscordチャンネルのWeb掲載許諾、実環境のバインディング・鍵・承認運用・staging検証・復旧確認が必要 | [#42](https://github.com/nitr0yukkuri/event-community-lp/issues/42)、[#61](https://github.com/nitr0yukkuri/event-community-lp/issues/61)。未設定と設定済みの区別を本番アカウントで検証していない |
| P0 | Go Botから受信、承認、Web/API/RSS/ICSまでの実環境通し試験は未実施。メモリ内キューは満杯や再起動で候補を失う | [event-link-guard #37](https://github.com/nitr0yukkuri/event-link-guard/pull/37) と Draft [#38](https://github.com/nitr0yukkuri/event-link-guard/pull/38)、[#39](https://github.com/nitr0yukkuri/event-link-guard/pull/39)。再送は限定的で、429も無条件には再送しない |
| P0 | 公式サイト取得は利用条件を守る必要がある。connpassは非APIクローリングを規約で禁止 | [公式利用規約](https://connpass.com/term/)。取得前に拒否する Draft [#98](https://github.com/nitr0yukkuri/event-community-lp/pull/98) は未マージ。公式API申請や採用判断は未実施 |
| P1 | 一覧の共有URL照合は合成データ増加時に多数の行を読む。索引を利用する案とローカル比較を用意 | [#95](https://github.com/nitr0yukkuri/event-community-lp/pull/95) はmainにマージ、Draft [#97](https://github.com/nitr0yukkuri/event-community-lp/pull/97)。本番負荷・課金・マイグレーション未検証 |
| P1 | 抽出可能なソース、学生支援等の欠損、管理画面の操作量、検索条件の対応範囲を実データと運営作業で検証する必要がある | [#47](https://github.com/nitr0yukkuri/event-community-lp/issues/47)、[#54](https://github.com/nitr0yukkuri/event-community-lp/issues/54)、[#57](https://github.com/nitr0yukkuri/event-community-lp/issues/57)。不明情報を推測しない |
| P1 | Analytics案に検証用metaタグの閉じ引用符欠落と、自動計測でURL等を収集する懸念をレビューで指摘 | [#96](https://github.com/nitr0yukkuri/event-community-lp/pull/96)。設定ID未確認、実際の送信・流出は未確認。採用前に修正と再レビュー |
| P2 | 検索意図抽出の評価、MCP・4 Skillsの実クライアント互換性、SEO/GEO流入や引用の実測 | [#82](https://github.com/nitr0yukkuri/event-community-lp/pull/82)、[#93](https://github.com/nitr0yukkuri/event-community-lp/pull/93) はmainにマージ済み、[#73](https://github.com/nitr0yukkuri/event-community-lp/issues/73)、[#14](https://github.com/nitr0yukkuri/event-community-lp/issues/14)。合成データ評価は実利用精度ではない |
| P3 | 英語対応と海外向け検索の需要検証 | [#74](https://github.com/nitr0yukkuri/event-community-lp/issues/74)〜[#76](https://github.com/nitr0yukkuri/event-community-lp/issues/76)。国内の公開・信頼性を優先 |

## 構成と境界

Discordの許諾済みチャンネルに投稿されたURLを、別リポジトリのGo Botが検知し、Community Ingressが認証・範囲を検査する。Discoveryが候補と公式出典を取得・分類し、Editorで運営者が確認した後にPublisherが版と承認証跡をD1へ保存する。`community_events` は公開済み版、承認証跡、共有URLの照合により公開候補を絞る。Site WorkerがWeb・API・RSS・ICSを提供し、MCPは別Workerで無効が既定。Member-count Workerは招待情報をKVに保持する独立経路。BotやWorkerを設定済み・稼働済みと仮定しない。

Worker分離は書き込み権限や障害を分ける利点がある一方、設定、鍵、監視、無料枠の確認が増える。現段階で分割・統合の追加変更を正当化する実運用測定はない。#95 はDB公開境界を変更せず照合方法だけを変える設計判断と復旧手順を含む。以前のホームの仮一覧は通常の公開投影を通らず、#99でmainから削除された。本番への反映は未確認。

## ローカル性能観測

合成データ100・1,000・10,000件のローカル workerd / D1 を使用し、10,000件は8検索を各3回実行。修正前と索引案の結果・順序は全ケース一致した。`rows_read` の例は直近一覧568,733→569、複合検索429,420→429、締切100,070,408→80,246、該当なし20,001→20,001。詳細と再現手順は #95 / #97。実装範囲が異なる処理の時間を直接比較しない。

これは本番のD1請求、p95、CPU、同時アクセス、外部通信、LCP・CLS・INPを示さない。無料枠で運用可能かは共有アカウントの利用量と実アクセスが未測定のため未判定。費用の上限と監視・停止方法を決め、許可されたstagingで検証する。本番への負荷試験は未実施。

## テストと未検証事項

- #99 は旧プレビューフラグを有効にしても未承認の固定一覧が出ないことをビルドとブラウザーテストで検証。モバイル幅のエミュレーションは実機ではない。
- #98 のCI成功、#99 はCI成功後にmainへマージ済み。Bot #39 はGoテスト・vetとGitHub Actionsのraceテスト成功。Go依存の更新案 #40 は公式脆弱性診断が成功し、mainへの反映は未確認。Draft PRはmainに未反映であり、いずれも本番反映を示さない。
- イベントの発見時間、検索成功率、公式サイト遷移率、Discord参加、登録時間、誤掲載率、鮮度、SEO/GEO/MCP経由流入、月額費用は未測定。Discord参加人数をWeb利用人数とみなさない。
- 実環境のD1/KV/Worker構成、バックアップ復旧、障害時停止、Web公開設定、検索エンジンのインデックス、実スマートフォン、公式MCPクライアントを確認する必要がある。
- 許諾の取得、外部サービスの設定変更、実データ公開、課金、本番負荷試験は別途明示的な許可が必要。
