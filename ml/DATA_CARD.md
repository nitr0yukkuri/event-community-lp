# Event Search Dataset v0.2 — Data card

関連: #65（評価基盤）、#63 / #64（検索契約）、#66 / #67（モデルと推論比較）。

## 目的と範囲

国内技術イベント向け検索文から、現在の共通検索契約で表現可能な条件を抽出する。イベントの実在・事実・公開可否は学習対象ではない。SQL生成、任意URL取得、管理データアクセス、AIによる公開承認は対象外。

現行実装の対応範囲ではなく、現行**検索契約**を教師ラベルの基準とする。対応できない必須条件を含む入力は clarify とする。例えば学生限定、一般参加資格、懇親会費、CfP、金額範囲、複数タグ・OR は、契約に対応する条件が追加されるまで勝手に緩和しない。交通費等はこのドメインの学生支援検索として扱う例を含む。意図が曖昧な場合の判断は今後のレビュー対象。

## v0.2 の変更と未解決のラベル

v0.1 は `datasets/search-intent-v0.1.mjs` に凍結したまま残す。v0.2 は、固定基準時刻が2026年12月10日（日本時間）の「来月開催」を含む validation 8件だけ、2027年1月1日以上・2月1日未満の開催日と明示の地域・カテゴリを持つ ready に訂正した。入力、分割、グループと ID は維持するため、歴史的な `val-unsupported` というグループ名には対応済みの8件も残る。ラベルはクエリとカレンダーから記述し、パーサー出力から生成していない。SHA-256 とデータ版が変わるため、旧版レポートや予測ファイルとの直接比較・混用はしない。

v0.2 も独立レビュー前の合成データである。「大阪あたり」等の近傍表現を厳密な大阪府とみなす30件や、学生向けに限定されていない交通費・宿泊費支援の文は、現契約の検索範囲との対応が曖昧で再評価が必要。宿泊費フィルターは確認済みの個別の**学生支援**に限られ、一般向けの支援全体を意味しない。challenge の口語表現も含め、これらを安易に機械で再ラベルしない。

## データの構成

| Split | 件数 | 用途 |
|---|---:|---|
| train | 700 | 学習候補（10テンプレート族） |
| validation | 150 | 調整・比較（5族） |
| test | 150 | テンプレート族を分離した固定合成評価（5族） |
| challenge | 40 | 別途アシスタントが記述した口語・境界日・曖昧・非対象ケース |

合計1,040件。1,000件は決定的レシピから生成し、40件はJSONで固定。利用者の実検索ログ、Discord投稿、個人情報、実イベント名・URL、外部コーパスは使用していない。教師ラベルはテンプレートの意味・契約から構成し、既存パーサーの出力を正解として使わない。

データは合成であり実ユーザー分布を再現するとは限らない。同じ語彙・条件組合せが異なるsplitに存在しうる。テンプレート族分離と正規化完全一致検査は、意味的な近重複がないことを保証しない。challengeは人手独立レビュー済みではない。公開前に第三者レビュー、誤ラベル修正、独立実ユーザー相当のデータが必要。文字trigram Jaccardの監査スクリプトを追加したが、意味的な重複は人手で確認する。テスト結果を見て調整した場合は、新しい未使用の評価集合を作る。公開再配布・学習済み重み公開時はリポジトリおよび採用モデルのライセンス方針を別途確認する。

## レコード

id / split / group / referenceTime (ISO UTC, JSTで解釈) / origin / query / expected.status / expected.args / reason（棄権理由の分類）。

ready は条件全てが現契約で表現可能。clarify は非対応・矛盾・不明・対象外など。partial args は実行しない。日付の上限は排他的。期間・金額・対象資格は意味の違いを保つ。

## 実行（Node.js 22、追加依存なし）

```sh
node --test tests/ml-evaluation.test.mjs
node ml/evaluation/run.mjs export train > train.jsonl
node ml/evaluation/run.mjs predict-input validation > validation-input.jsonl
node ml/evaluation/overlap.mjs > overlap-report.json
node ml/evaluation/run.mjs rules validation > validation-report.json
node ml/evaluation/run.mjs rules test > test-report.json
node ml/evaluation/run.mjs rules challenge > challenge-report.json
```

生成データは同じレシピ・Nodeバージョンで再現し、出力レポートに全データのSHA-256、版、runtime、splitを記録。データ変更時は版を更新し、評価対象を固定する。export のJSONLには教師ラベルが含まれる。推論には正解を含まない predict-input を使用する。外部モデルに渡す内容は query/referenceTime と固定検索契約に絞る。test/challengeを学習・プロンプト例・しきい値調整に使わない。

外部モデルはオフライン予測ファイルで同じ評価器に接続できる。1行ごとに id / datasetSha256 / intentVersion / prediction（status と args）を含め、全行を揃える。

```sh
node ml/evaluation/run.mjs predictions validation predictions.jsonl
```

現段階で外部APIは呼ばない。APIキー、GPU、モデル重み、Python依存、Cloudflareの設定やデプロイは不要。

## 指標

- 完全一致率: statusが一致し、readyなら全argsが一致。clarify は理由や説明文の正しさを評価しない。
- スキーマ妥当率: 有効な出力エンベロープと条件検証。clarify の部分条件は各項目の型・値を検証するが、組み合わせの矛盾は許す。無効出力は棄権として正解に数えない。
- falseReady: clarify正解に対してreadyを返した件数（無効readyも含む）。
- overAbstain: ready正解に対して有効readyを返せなかった件数。
- 項目別・micro・macro F1: キーと値の完全一致。値違いはFPとFN。棄権時のpartial argsは実行しない。
- missing / added: 必須条件の欠落・誤値・余計な条件があるレコード数。
- latency: 1回の同期呼び出しのプロセス内計測。オフライン予測モードでは検索テーブル参照時間を表示せず、任意の申告値のみを別に集計する。

現時点では精度目標をCIの合否にしない。評価器の整合性とスキーマ境界をCIで検査し、ベースラインを記録する。実際のD1検索結果のprecision/recall、実ユーザー価値、モデル学習・費用・GPU/CPU推論性能は別工程。

オフライン予測の各行には、任意で `latencyMs` と `costUsd` を数値で記録できる。レポートは記録件数、遅延のp50/p95、記録された費用の合計を出す。未記録は0として扱わない。値は実行者の申告であり、この評価器が推論時間や請求額を検証したものではない。モデル名・バージョン・実行環境・費用算出方法は別途記録し、同一条件で比較する。

## LLM経路の評価（オフライン予測の生成）

任意のLLM経路（`shared/search/llm-intent.mjs`）は、`predict-llm.mjs` で予測ファイルを作り、既存の評価器に渡して測る。CLIは `query` と基準時刻を受け取るが、ルール解釈はローカルで先に実行する。モデル呼び出しが許可される場合も、Workers AIへ送るのは条件として消費されなかった短い断片（最大20文字、ラテン文字・数字を含まないもの）だけで、全文や基準時刻は送らない。正解ラベル・split名・データ版も送らない。詳細なガードは [自然言語検索の設計記録](../docs/search-intent.md) を参照。

```sh
# 事前に環境変数で Workers AI の REST 認証を渡す（値をリポジトリやログに残さない）
# CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN（Workers AI の実行権限のみ）、任意で LLM_INTENT_MODEL
node ml/evaluation/predict-llm.mjs validation llm-validation.jsonl
node ml/evaluation/run.mjs predictions validation llm-validation.jsonl llm-validation-report.json
node ml/evaluation/run.mjs rules validation   # 比較用のルール単体
```

- 既定の比較対象は validation。test / challenge は、プロンプトとモデルを固定した後の最終実行でだけ `--final` を付けて実行する。プロンプトの調整やしきい値決めに使わない。train は評価に使えない。
- 出力は新規ファイルのみ（上書きしない）。標準エラーに、LLMが採用された件数・ルールに戻った件数・戻った理由別の件数を出す。
- `latencyMs` は呼び出し側の実測時間（ネットワークとルール処理を含む）で、Worker内の遅延ではない。`costUsd` は記録しない。Workers AI の利用量は、アカウントの利用状況で別途確認する。
- 評価データは合成データで、実ユーザーの入力ではない。評価CLIへ渡すクエリ全文と基準時刻はローカルで使う。Workers AIへの各呼び出しで送るのは、上記条件を満たした短い未解釈断片だけである。
- 見る指標: ルール単体に対する overAbstain の減少と、falseReady が増えていないこと。falseReady が増えたモデル・プロンプトは採用しない。
- LLM経路は「ルールが取り残した短い語句が言い回しか検索条件か」を判定するだけで、条件の抽出はしない。語句単位の判定は `ml/datasets/leftover-probe-v0.1.json`（言い回し24・条件41、開発用の小さな合成データ）と `probeFragments` で測る。条件を言い回しと誤判定する件数（falseFiller）は 0 を採用条件とする。
- Workers AIを使った過去の合成データ実験は[自然言語検索の設計記録](../docs/search-intent.md)に記録している。独立した実ユーザー評価ではなく、費用も記録していない。challenge splitでは以前の実装に誤った条件解釈が1件あり、その後に決定的な否定表現ガードを追加したため、同splitは修正後の独立評価には使えない。LLM機能は既定で無効のまま。専用学習モデルの推論費用・本番レイテンシ・実データでの品質は未測定。
