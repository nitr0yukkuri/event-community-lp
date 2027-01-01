# Private editorial operations (experimental)
The dedicated editor Worker is a CLI/service interface, not a public admin web page. Default disabled, no workers.dev or previews. Existing Discord Bot handlers are untouched. One trusted operator token maps to one configured actor ID and full editorial capabilities; not multi-user RBAC. Protect the exact HTTPS origin behind Cloudflare Access/service authentication and WAF, configure a separate namespace, secret rotation, logging/redaction and operator ownership before production. Access is defense in depth; optionally supply both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET to the CLI or local UI for a Service Auth policy. The Worker still checks its separate bearer token. Actual Access policy and bypass-path verification must be performed in staging. Generate at least 32 random bytes as base64url, set EDITOR_TOKEN through secret management, never commit or place credentials in command JSON. No endpoint or real token is provided. Operator CLI sends only POST, never redirects, no browser cookies/Origin. Store command files privately (*.local.json); the JSON response may include internal drafts and candidate data. Do not post it publicly.

## Workflow
1. Set EDITOR_ORIGIN and EDITOR_TOKEN in local environment; run npm run editor -- command.local.json. Use a unique random operationId for each mutation, reuse it only for an exact retry. No auto-confirm or auto-approval. 
2. Add with {"action":"add","operationId":"unique-id","event":{...}} (see domain.mjs for fields); or enqueue an allowlisted public official URL with {"action":"enqueue","url":"..."} when discovery is explicitly enabled. Use candidates, then promote with exact id/version/itemIndex and manually reviewed event. Promotion remains REVIEW.
3. Use {"action":"preview","slug":"..."} to retrieve exact event and requiredEvidence. Edit with slug, current version, patch and operationId. The previous approved version remains in the internal approved catalog; external display also requires its explicit active occurrence grant.
4. Inspect official sources for every requiredEvidence key. Confirm with {"action":"confirm","slug":"...","version":1,"operationId":"unique-id","event":{...exact preview event...},"sources":{"name":{"url":"...","checked_at":"2026-12-10T10:00:00+09:00"}}}. Supply ALL required keys, including each scholarship program's own source URL. This example intentionally omits fields; it cannot be approved. Review is actor- and revision-bound and expires in 15 minutes.
5. Approve separately with action, slug, version, operationId after checking preview again. Reject or emergency unpublish via respective command. No automatic external publication. Same actor must confirm and approve; external display requires the separate occurrence grant below.
6. Poll {"action":"observations","limit":20,"offset":0} for pending program observations and unavailable sources. Check official information; if facts changed, edit and approve corrected revision, then explicitly acknowledge observation on current revision only after verifying it still matches. For unchanged content use {"action":"resolve","slug":"...","version":2,"operationId":"unique-id","observation":{"program_id":"...","content_hash":"...","source_url":"...","observed_at":"...","verified_at":"...offset timestamp..."}}. Exact observation version/hash/time CAS; concurrent updates require recheck. Unavailable sources cannot be acknowledged as unchanged. No raw page content saved. This acknowledgment attests human review; it does not update event facts or their verification timestamp. No push notifications: operators poll the private review queues.
7. Review queue supports current published program observations; legacy event-level monitor observations remain in source_checks. Monitor reserves oldest-due capacity, maximum 12 program rows/day at current cron; no guaranteed 24h freshness for larger backlogs. Existing source limits and terms must be reviewed before enabling. Public warning is conservative, not automatically verified status. Same program ID + URL observations carried across consecutive approvals, not across removal/withdrawal/source change. In-flight program observations may follow an approval only when the same source/program and exact carried baseline still match. Other superseded observations are counted separately; new revisions without observations are due on the next scheduled check. Event monitoring also re-fetches a newly approved, due revision once when an in-flight write loses its compare-and-set; repeated publication races remain bounded and are retried on later scheduled checks. Equal-time writes are rejected. Event-level warnings appear on public details and API/MCP projections. 
8. Test staging D1/Worker, credentials, role ownership, backup and emergency stop before production. No production deploy, records, credentials, operational SLO verification performed by this change.

## Queue-based operation
Use `reviews`, `candidates` (when discovery editing is enabled), `observations` and `eventObservations` to inspect work awaiting review. Editorial management does not send Discord notifications. Initial review-ready source research is in editorial/drafts; no automatic import/publication.

The `eventObservations` command lists current approved event/legacy support observations. Change flags are sticky for that revision; resolve them by rechecking all official facts and approving a new reviewed revision, not by suppressing flags. Unlike individual program observations, event-level flags are not carried across approvals; the operator must review the full event. The editor rate limit is applied after token authentication so unauthenticated requests cannot consume the authorized quota; an external WAF/Access still must bound ingress. Run npm run editor:ui locally to inspect queues, preview and submit explicit JSON commands in a browser. Bind only to loopback; no public admin route. The UI proxy checks exact Host, Origin and an ephemeral CSRF token; service credentials remain in the local process. Stop it after use. Do not expose the port or forward it. This is a minimal operator UI, not a multi-user web application.

Initial program observations that lose a publication race re-fetch the current due revision once if the program ID and official URL still match. Repeated races or changed sources remain scheduled for a later check. Retention, event and program monitoring failures are isolated by job; the scheduled invocation reports failure after attempting each job.

Confirmation receipts persist the original evidence and expiry atomically with the effective review. An exact retry with the same operation ID never renews the expiry. A deliberate new review requires a new operation ID; conflicting inputs are rejected. Use separate IDs for confirmation and approval in the UI/CLI. Receipt retention and actor redaction still require an explicit production retention policy.

Legacy support observations compare with the immediately preceding approved revision's hash when the official support URL is identical and no current baseline exists. This is a conservative comparison, not evidence of accuracy or continuous coverage, and may flag a change already incorporated by the editor. A first observation without any comparable hash remains a baseline only.

The loopback UI supports paginated review queues, selecting a draft, editing common fields, and preparing explicit source confirmation/approval/rejection/unpublish commands. Evidence fields must be filled by the operator; no inferred source attestation. Commands are shown as JSON before execution; mutation IDs are generated once and exact failed/uncertain requests can be retried. Some complex fields, including individual scholarship program records, still require JSON. The UI does not publish or approve automatically.

When AUDIT_RETENTION_DAYS is explicitly enabled, old confirmation and observation resolution actors are redacted and expired old review authorizations removed. Redacted receipts preserve their IDs and evidence but are no longer replayable by the original actor. Source evidence and other retained identifiers still require a documented retention policy.

The local UI can select an individual discovery candidate and prepare a promotion command using a form. Extracted fields are unverified; the operator must open the official source and enter the actual confirmation time. Promotion only creates a review draft, never approval or publication. Listing permission and technical relevance remain unknown until explicitly reviewed. Complex fields still require the JSON command.


## 自動取得できない候補の手動確認

Discovery編集が明示的に有効な場合、ローカル管理画面の「自動取得できない候補」から、期限内の取得失敗を確認できる。失敗理由は取得の状態であり、イベントの有無や掲載許諾を意味しない。URLを開く前に取得元の利用条件を守り、公式ページを人が確認する。connpassは汎用クローラーで取得しない。2026-12-16時点の[公式ガイド](https://help.connpass.com/api/)では、フリーAPIは個人・コミュニティ向けで申請・審査が必要、業務利用は不可、12秒につき1回かつ1日100回まで。公開サービスとしての利用目的が許されるかは[API規約](https://help.connpass.com/api/api-term)を確認し、必要な承認を取得する。APIキーの申請・外部通信・課金をこの機能は行わない。

「手動で確認」で、イベント名・日時・種類・形式・状況・実際に確認した日時を入力し、確認できた場合だけ技術タグや参加対象を選ぶ。「登録案を準備」→内容確認→実行で作成されるのは承認待ちの下書きであり、自動取得の成功、掲載許諾、技術イベント対象、公開を意味しない。同じ候補の版を同時に処理したり、URL・日時が既存のイベントと重複した場合はエラーになる。正確な再送には同じ操作IDを使う。

下書きのプレビューでは開催情報、参加費、懇親会、学生支援、国・地域、技術タグなどの共通項目を編集できる。編集するときは、変更後に実際に公式情報を再確認した日時を入力する。外部掲載の許諾・技術イベント対象・一般公開対象は、それぞれの根拠が確認できた場合だけ明示する。個別の学生支援制度など複雑な項目には引き続きJSON入力が必要。その後、項目ごとの出典と確認日時を入力し、確認操作と承認操作を別々に行う。外部公開には共有済みURLに加え、開催回・承認版・公開時刻の明示許可が必要である。

失敗候補は従来どおり保持期限を過ぎると削除される。手動復旧は一候補につき一件の下書きを作る。複数イベントを含むページは残りを別途登録・審査する。送信前のDiscord掲載許諾、取得元の条件、本番設定と実機確認はこの機能を追加しただけでは完了しない。詳細な設計上の制約は [ADR](adr/2026-12-14-manual-failed-candidates.md) を参照。

### 開催回ごとの外部公開許可と撤回

公式情報の版を承認する操作と、共有カタログに外部公開する操作は別である。同じURLの共有台帳は候補取得の根拠で、開催回の掲載許諾ではない。既存URLからの自動移行・自動公開は行わない。新しい公開版（延期、編集）には改めて明示許可が必要。

1. `{"action":"occurrenceStatus","slug":"event-..."}` で現在の承認済み公開候補版、公開時刻、操作sequenceと共有状態を確認。
2. 公式情報と共有対象の開催回が一致すること、掲載の根拠と許諾を人が確認。 `{"action":"grantOccurrence","slug":"event-...","version":1,"publishedAt":"<statusのpublished_at>","priorSequence":0,"operationId":"unique-action-id"}` を明示実行。旧status/競合は失敗する。未承認の改訂がある場合はgrantを停止し、承認済み最新版と公式URL・開催日時を再確認する。
3. 共有開催回の撤回は `{"action":"revokeOccurrence","slug":"event-...","operationId":"unique-revoke-id"}`。次回のWeb/API/feeds/MCP/Discord検索結果から除外する。既に利用者に送った内容、外部キャッシュは取り消せない。再送で復活しない。撤回後の再公開は改めて許諾を確認し、最新statusで別の `regrantOccurrence` を実行する。通常grantでは復活不可。
4. 公式情報の独立掲載許諾自体の取消は従来の `unpublish` で別に停止する。投稿単位の削除やURL単位候補取消はまだ実装しない。投稿者・本文・メッセージIDを新規保存せず、管理操作の最小限の監査のみを保持する。

管理画面にも同じ操作を準備するボタンがあるが、必ずJSONを確認して別の実行操作を行う。通常投稿の取得・外部掲載許諾が未確認ならこの機能の実環境公開はしない。

公開日時の既存互換性: first_published_at / RSS pubDate は従来どおり公式情報の初回承認時刻であり、共有公開許可(grant)の時刻ではない。公開カタログの表示開始・再公開時刻の監査は開催回操作台帳を参照する。

### 独立した公式情報の掲載（別の取得経路）

Discord投稿・ロール・API由来候補を使わず、運営者自身が独立して発見し、ページ内容と利用条件を確認した主催者公式情報だけを対象にする。投稿者のデータを再利用しないため、この経路では個別のDiscord投稿者の許諾を前提にしない。掲載の権利や提供元の利用条件は別途必須であり、公開ページやAPIであることだけでは許可の証明にならない。

初期状態の許可済みsource policyは0件。取得元ごとの外部公開（Web/RSS/ICS/MCP/Discord利用者向け検索を含む）の条件と非個人データの範囲、利用目的、確認元、期限を運営者が審査し、別途構成管理する。ソース許可の追加APIは提供しない。許可しない既存sourceやDiscord起点の候補、Connpass/Doorkeeper等の取得対象・利用目的を勝手に拡大しない。自動取得、API呼び出し、実データ登録、課金はこの変更に含まない。

1. 「利用条件確認済みsource一覧」または {"action":"independentPolicies"} を取得する。policy ID、公式origin、利用条件URL、確認・失効日時、撤回状態を確認。
2. 運営者が独立発見した完全なイベント情報、利用条件確認済みpolicy ID、独立取得・公式事実・利用条件・非個人情報の4つの明示確認を入力し addIndependentOfficial を準備。既存開催回は同じ公式URL・日時、slug/current versionを確認して replaceIndependentOfficial で完全な新しい版を登録。通常のadd/edit/promoteや候補結果の貼り付けでは独立証明を付けない。登録は承認待ち、全項目の既存公式確認・承認が別途必要。本初期実装は全項目が同じ正規公式ページから確認できる場合に限定する。複数出典・別URL支援制度はこの経路では未対応。
3. occurrenceStatus の current approved version/publishedAt/sequence と valid_independent_proof_id を確認し、grantIndependentOfficial（撤回済みは regrantIndependentOfficial）を明示実行する。既存grantOccurrenceとの自動切替、旧版・通常patchへの許可継承、共有URLからの独立証明はない。独立版へ変更した開催回は以降も完全な独立再取得と新しい証拠が必要。
4. 開催回撤回は両経路共通の revokeOccurrence。sourceの掲載条件が変わった場合は revokeIndependentPolicy（policyId と operationId）が該当policyの外部公開を一括停止し、期限切れも自動的に非表示。source policyの再有効化は旧IDを改変せず、新しい審査済みpolicy ID・完全版・新grantで行う。旧公開履歴からも失効した独立版を除外する。既送信・外部キャッシュは取り消せない。

操作の原子的な証拠台帳、publish版と時刻・sequenceの競合検証、許諾状態の公開投影を検証する。本番適用・保持方針・source利用条件の実確認は別途必要である。

手動限定のsource policyによるイベントは、独立証拠の作成時点から承認前・公開撤回後・通常編集後を含めて自動再取得の対象外。イベント/支援制度の定期監視およびDiscord管理コマンド refresh は独立取得履歴を確認してネット通信を拒否する。独立経路へ切り替える前の正当に許可済みリクエストが既に開始されていた場合、その通信自体は取り消せないが、後続取得・旧観測の保存と新しい版への引継ぎは拒否する。手動レビューで情報鮮度を維持する。別の既存共有イベントの取得許可は変更しない。

明白なメールアドレス、電話番号、Discordメンション/識別子、Discord参照、認証情報や個人識別URLなどは独立登録及びgrant前に拒否する。これは不完全な機械的補助で、全ての個人情報・権利問題や取得元を自動判定できない。運営者は氏名・個人住所なども含まないこと、個人データでない会場情報と公式事実だけであることを毎回目視確認する。
source policy追加の運用審査には、提供元、正確なoriginと許可範囲、Web/API/RSS/ICS/MCP/Discord等の再提供目的、許可されたフィールド・非個人情報範囲、公式利用条件URLと掲載許諾根拠、確認担当者、承認日・失効日、手動のみか自動取得も別途許可されるかを文書化する。この実装は手動限定のため、自動取得可能な別の契約・source adapter追加は別途レビューが必要。origin全体の許可が確認できない場合、曖昧な許可を登録しない。許可済みsourceの初期値は0件。
