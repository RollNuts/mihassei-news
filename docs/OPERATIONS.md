# 運用の入口

対象は [未発生新聞](https://veripsa.com) と `RollNuts/mihassei-news`。各タスクはこの共通手順と担当分の資料を読み、同じ規則をプロンプトへ複製しない。改善履歴はPR・コミットに残す。

## 担当と正本

時刻はJSTの予定枠。実際の有効状態・時刻はAutomations、機械処理はワークフローと設定JSONを確認する。実行遅延があるため、時刻をずらすだけでは重複を防げない。

| 担当 | 予定枠 | 担当する変更・受け渡し |
| --- | --- | --- |
| 記事発行 | 毎日07:30・19:30 | 通常ニュースは既存の2枠で1日2本程度とし、1本の具体性と初見の分かりやすさを優先する。題材・形式の幅と品質判定は[EDITORIAL_LOOP](EDITORIAL_LOOP.md)を正本とし、品質ゲートを下げた穴埋め・他枠での増刊をしない。今回の記事の画像・選抜字幕、発行引き継ぎ2行 |
| 公開後レビュー・画像回収（ChatGPT） | 平日08:05・09:05・10:05・13:05・16:15・20:05／土日08:05・20:05 | 停止後の明示引継ぎも下記共通手順で同枠内に回収する。市況担当からの明示的初読移譲を含む、初読待ちPR、新着・改稿・未完了を合わせて最大3記事。本文の独立初読・必要修正・CI・通常統合・記事の本番確認を続け、写真も実行可能な工程はGPTが担当する。保存・実機・ツール能力が足りない画像も現記事SHA・候補参照・同PRを既存引継ぎに残し、基盤の故障だけ担当表に従って修理を依頼する。補助解説図と初見理解はEDITORIAL_LOOP、写真はVISUAL_OPERATIONSに従う |
| 朝編集・月曜は週次判断 | 毎日05:45 | 月曜だけ冒頭に週次編集を行い、過去7日の実文と実測から翌週に変えることを1つ決める。続いて通常の[日次編集](EDITORIAL_LOOP.md#次の発行へ学ぶ)で前日の掲載と初読結果を照合し、日次メモと次候補を07:30の発行へ渡す |
| 障害修理（ChatGPT） | 定例なし／明示された障害時のみ | 既存のサイト日次改善が、各編集担当から実証されたコード・CI・認証・保存基盤の故障を引き取り、今回使える実行環境とGitHub接続で修理する。修復成果と同じ候補・PRを元の編集担当へ返し、正常な執筆・画像採否・公開処理は重ねない |
| サイト日次改善 | 毎日22:40 JST | Xの定常監査はGitHubに任せ、前回の取得成功以降に変わった送達・実投稿・異常だけを照合する。初回は旧X担当の最終取得成功から続ける。下記の未公開PR回収後、水曜は[週次SEO・UX点検](SEARCH_INDEX_REFRESH.md)、他の曜日は表示・操作の不具合と明示された未完画像を扱う |
| 週刊グラビア編集・公開 | 毎日06:00 JST | 日曜〜土曜の7人を週初めに一度だけシャッフルして固定し、毎日当日担当1人の新作とコラムを[写真特集の掲載基準](EDITORIAL_LOOP.md#写真ストックと制作量)に従って公開する。既刊第1号は保持し、新号は公開済み特集だけを目次へ順に追加する。素材は既存のモデル別GPT制作チャットから受領し、編集・掲載担当は新規生成をしない。日次近況は下記の人物別既存タスクへ分担し、編集は未完了の復旧だけを扱う。新しいタスク・workflowは作らない。既存7人の制作タスクは毎日の近況と、EDITORIAL_LOOP「写真ストックと制作量」に定める在庫連動の補充・原本受渡しを同じ既存枠で行う。100枚は累計目標で、追加の枠や臨時起動による埋め合わせはしない。形式・固定順・遅延・品質・プロフィールはEDITORIAL_LOOPを正本とする |
| 未来相場観測室 | 平日08:30（寄り前）・09:40（寄り後）・12:40（後場）・15:50（引け後）の4枠 | 週20枠。確認できた日米の市況と注目株の値動き・公表材料を既存枠で届ける。新材料がない枠は見送る。記事・出典・既刊の扱いは[SERIAL_EDITING_GUIDE](SERIAL_EDITING_GUIDE.md#未来相場観測室の市況と注目株)を参照 |
| X朝・X夜 | 一時停止 | 手動投稿の原稿案と配信後の編集メモ |
| X自動投稿 | 停止中 | 本人の明示依頼でのみ再開する。[送信設定と停止手順](../social-bot/article-picks/README.md#配信) |

| 内容 | 正本 |
| --- | --- |
| ニュースの企画・執筆・出典・品質判定 | [EDITORIAL_LOOP.md](EDITORIAL_LOOP.md) |
| 次の重点／題材と採用状態 | [DAILY_EDITORIAL_BRIEF.md](DAILY_EDITORIAL_BRIEF.md)／[EDITORIAL_IDEAS.md](EDITORIAL_IDEAS.md) |
| 画像の目視採用・表示検証 | [VISUAL_OPERATIONS.md](VISUAL_OPERATIONS.md) |
| 選抜動画の字幕・待ち理由・生成 | [MOTION_CLIPS.md](MOTION_CLIPS.md) |
| 小説の正史／市場予測の固定条件 | [SERIAL_EDITING_GUIDE.md](SERIAL_EDITING_GUIDE.md)／`content/serials.json` |
| Xの現行経路・停止中経路・編集基準 | [social-bot/README.md](../social-bot/README.md) |
| 実装・PV定義／SEO点検 | [ARCHITECTURE.md](ARCHITECTURE.md)／[SEARCH_INDEX_REFRESH.md](SEARCH_INDEX_REFRESH.md) |

朝のメモと月曜の次週方針は朝編集が、次枠の2行は発行担当が更新する。候補の採用済みURLは公開を確認してから更新する。他担当の引き継ぎを上書きせず、正常な箇所を毎回改稿しない。

**公開確認だけを記録するdocs-onlyのmain更新は作らない。** 記事を本番確認した後はURL・revision・検証結果をその発行タスクの結果へ残し、次の発行枠の開始時に最新mainの既刊・本番revision・直前の公開結果を照合する。前回分の候補採用状態、公開URL、末尾の発行引き継ぎ2行が遅れていれば、**今回の新記事など公開物を含むPRへ同梱して**正本を追いつかせる。次枠が見送りなら引き継ぎだけのPRは作らず、次の公開変更または日次編集の通常更新で回収する。これによりCloudflareの本番Buildを公開物が変わらないmain commitで増やさない。

## タスク間の優先順位と変更権限

複数タスクが同じ時間帯に動いても、担当外の改善を取り込んで仕事を広げない。各タスクの自動化プロンプトはこの節を参照し、ここにある規則を全文複製しない。

1. **未完了の復旧が新規改善より先。** 同じ記事・PR・配信・画像に未完了があれば、次のタスクは別の修正を重ねず、既存担当の完了状態を確認する。重大な本番障害・CI回帰は例外として最優先で直す。
2. **記事発行は新作1本の品質と公開を担当する。独立した初読を同じ実行で行えない場合は、同じPRの初読と公開を既存の公開後レビュー担当へ明示的に移譲する。** 全体ルール、Automations、X設定、週次方針を各発行枠で変更しない。公開後の最初の「次の記事」は、自然な共通タグを持つ古い記事があれば関連話題を優先し、なければ時系列で進む。タグは回遊のために捏造せず、本文に本当にある持続的な題材だけを再利用する。
3. **日次編集は必要な既刊の再読・改稿と次候補を担当する。** 読み取りに迷う原文を具体化し、意味の理解を妨げる箇所の修正を最優先に、既刊改稿は1〜2本までとする。具体的な判定・記録はEDITORIAL_LOOPに従う。全体の配分・スケジュール・Xの配信方式を毎朝変更しない。`page_views_per_hour` と `continuation_share` は補助指標として使い、少数例から当たり型や回遊施策を確定しない。
4. **週次編集だけが継続ルールを見直す。** 7日分の実測と実文を比べ、翌週に変えることは原則1つ。緊急障害を除き、複数の編集ルール・配分・運用を同時に変えない。
5. **公開後レビュー・画像回収は、明示的に引き継がれた未公開PRの初読と公開、新着の理解と写真の完了を担当する。** 発行担当は、独立した読み手を使えない場合にPR本文の既存欄へ「初読待ち／変更担当reviewer／slug／現head／記事SHA／元run ID」を残し、以後は同枠の再試行でも書込み・新生成・mergeを止める。reviewerはmain差分0でもこのPRを優先し、公開予定文だけの初読を作者の説明より先に行う。必要な修正・再読・最新headのCI・安全な統合・本番確認は同じPRで引き継ぐ。初読が未完了なら担当を維持して次の既存枠へ渡し、paused/in_progressだけで担当を戻さない。通常の新着・改稿・明示未完了も、公開文だけで主語・動作・因果・時間順・見出しとの一致を確認する。EDITORIAL_LOOPの既存6点に従い、理解を妨げる具体的な箇所だけを直して再読し、本文を確定してから写真を扱う。題材・出典・編集レーン・自動化・X設定へ広げない。修正不要な本文と正常なaccepted画像は変更せず、各回最大3記事で未完了を優先する。
6. X送信が停止中でも記事・市況の公開を続ける。配信履歴の確認は読み取り専用の監査で行う。
7. **実測は役割別に読む。** 日次PVはサイトの動き、`page_views_per_hour` は公開年齢差を少しならす補助、`continuation_share` は記事から別記事へ進んだ粗い回遊、`x_arrivals` / `search_arrivals` は入口の補助指標。どれも実人数・読了・満足度・因果の証明にはしない。

**記事の本文処理と公開はMacの画像運転から独立させる。** 通常の新着は、独立初読で本文を確定し、その作業commitを基に写真を生成・保存・実表示で採否を決め、同じPRへ反映してから現headを機械処理へ渡す。画像工程を始めないまま本文だけを先行公開し、次の定期枠が拾うことを通常経路にしない。画像処理は1実行25分以内・新規生成1回までとし、停止・利用枠不足・実ツールエラー・時間切れの場合は、合格済み本文と適合する既存代替で記事公開を継続する。画像の実行場所別guardはVISUAL_OPERATIONSに従い、クラウドのためにMac接続を要求しない。

障害修理の担当範囲は上表を正本とし、Codexの利用再開を復旧の前提にしない。既存のサイト日次改善が実障害を回収し、通常の未公開PR・CI待機・写真待ちは元の編集GPTが引き続き担当する。初読未合格なら具体的な指摘を保持し、修正担当と独立再読担当を分ける。担当変更はPR本文の既存引継ぎ欄を現head・記事SHA・現在段階・次担当と操作へ更新し、コメントだけに残して本文の担当を古いままにしない。変更担当は同時に1人とし、受け渡し後の重複書込み・再生成・受領確認の往復を増やさない。

週刊写真で本人枠の原本保存試験が同じ工程・実エラーで続けて止まった場合は、週刊編集が本人の候補引継ぎに試した参照の種類・実行結果・修理担当の次操作を記録し、[週刊の引継ぎ](DAILY_EDITORIAL_BRIEF.md#weekly-stock-handoff)の本人欄でサイト日次改善へ渡す。サイト日次改善は明示された候補を引き取り、変更した経路と確認できた範囲を同じ候補へ返す。本人枠での保存・読戻しの結果で復旧を判断する。修理待ちの間も週刊編集は[写真ストックと制作量](EDITORIAL_LOOP.md#写真ストックと制作量)に沿って後続の受領済み素材を検品できる。

定期タスクの予定時刻はAutomationsを正とし、文書やプロンプトへ同じ時刻表を重ねて保守しない。時刻変更が必要な場合だけAutomationsとこの表を同時に更新する。

### 入力の再利用と利用上限

前回結果はCodeMode内で捕捉し、対象PR/slug・head・実行状態・現担当を先に抽出する。過去の結果全文や会話を追加で遡読・再掲しない。公開文の独立初読が必要な対象では作者説明を伏せ、初読後に必要な未完工程・次操作・実エラーだけを取得する。今回の実行で読了した同じ記事SHAの公開本文は後段の比較・要約・図の判断でも再利用する。確認範囲は担当の正本に従う。

資料は最新mainの担当・権限と未完了の確認から始め、これから行う工程の正本・必要節を読む。画像対象や図の判断へ進む前に画像規則を確認し、候補を更新する時に候補台帳を読む。全資料・全履歴を毎回入力する手順にしない。これは追加の取得・表示を減らす運用であり、会話に自動付与される文脈量や利用枠を変更する機能ではない。

利用上限を実表示・実返却で確認した場合だけ、観測時刻JST・対象run（特定できなければ不明）・実表示・実施済み/未着手の工程・保存できたheadや候補・同担当の次操作を既存結果または既存引継ぎへ残す。保存を確認できなければ未保存とする。`no_update`や結果欠落だけで上限と断定せず、未実施を0件・完了や過去runの停止原因へ置き換えない。起動前の上限で処理も保存もできない実行は、この手順で復旧したとは扱わない。追加課金・上限確認のための追加起動・新規タスクや会話への移し替えをせず、同じ対象から再開する。Chatへの移行は対応する設定変更と読戻しを確認できた時だけ成立とし、プロンプトの呼び名や設定保存だけで切替・上限解消を主張しない。

### 既存PRの停止・公開待ちの回収

公開後reviewerとサイト日次担当は、次の明示未完を同じ通常実行の中で最大1PR回収する。夜のサイト日次担当は曜日を問わず、Xに新着がない日やBufferの既知の制限が続く日も、未公開PRを確認してからサイト点検へ進む。本文点検の最大3記事という既存上限は維持し、ニュース・市場の回収記事もその内数とする。

| 対象 | 回収前に追加で確認する証拠 |
| --- | --- |
| 初読移譲後の停止 | 移譲先reviewerの実runが移譲後に開始・終了し、渡したheadの初読・公開が未完である |
| 承認後のCI・finalizer・本番確認の停止 | 元担当runが終了し、同PR・現headの最新attemptに実失敗、または前工程完了後の次工程未起動がある。近況・写真特集も含む |
| 編集・放送室などの通常統合待ち | 元担当runが終了し、変更範囲・確認済み内容・残る操作を同PRへ明示移譲している。finalizerの対応外でも除外しない |

共通して既存引継ぎのheadと現head、現担当、main・本番の状態を照合し、同じ対象が今も未完であることを確認する。回収に着手する自分の実行を除き、別の変更担当とCI・finalizer・配信検証に実行中の作業がないことを実確認する。初読の移譲先実行が未到来の原稿、正常な機械処理中、他担当の回収中は着手しない。取得不能や不明を実行中なし・未起動に置き換えない。Automations応答とPR本文はCodeMode内で捕捉し、`last_run.id`と`latest_result.run_id`が違う本文は過去の記録とする。`no_update`・`failed`・結果欠落だけで停止や対象0件と判定しない。

初読helperの `attention` にある `ordinary_editorial_handoff` は、朝編集・放送室の所定ファイルを変更し、PR本文に「通常統合の既存引継ぎ」などの見出しがある回収候補を示す。独立初読を先に済ませ、同PRの最新の移譲先・受取条件と上表の証拠を確認する。候補台帳は引継ぎ後に実際に公開された記事と照合する。他の明示未完も、既存引継ぎと同PRの実状態をkind・工程別に照合する。helperの`empty`・`outside_scope`を公開待ち全体の0件にしない。公開済みの過去PRを再監査せず、初読が必要な原稿は作者説明より先に公開文だけを独立初読する。近況・写真特集へニュース用の独立reviewerを追加しない。

条件がそろった古い同じPRから1件を回収する。書込み直前にheadと担当状態を再確認し、同PRの既存引継ぎ欄へ移譲時刻・終了済み元run・現head・止まった段階・一時復旧担当・次操作を保存して読み戻す。書込み担当は同時に1人とし、元担当は回収中のPRへ重複着手しない。既刊・元予測・原画像来歴を保持し、必要修正と独立再読、画像採否、現headのCIと公開許可は既存手順を通す。独立初読など必要条件を満たせない場合は承認せず、具体的な不足と次担当を残す。

原稿のCIを失効させる保守変更（実行コード・テストなど）を統合する時は、承認済みでCI・自動統合中の原稿を先に通す。原稿がこの修正自体を待っている場合は、修正を先に統合する。

実ログが`Main runtime changed since CI; fresh CI is required`など新しいCIを要求した場合は、実行コード以外の差分でも旧headの許可で押し通さない。旧許可を外して保存・読み戻し、同PRへ最新mainを通常mergeする。本文・採用画像・字幕・既刊と予測履歴の保持を確かめ、kind別の必要確認を満たした新headでCIと承認参照を更新する。現在の実コードが認めるdocs-only等の例外を勝手に広げず、成功済みの無関係なCIや古いattemptを流用しない。

承認がCI完了より後でも、同じPR本文に許可を保存し、下書きならreadyにする。GitHubの `Publication notice` は変更通知で、検査結果には数えない。mainの公開処理が承認者・現head・実際の `test` の成功を再照合する。CI完了と通知が重なっても同じPRの処理は直列に進む。

ニュース・市況・本人近況の承認済みPRが未統合なら、同じPR・head・実CIを下記の`readHandoffStatus`へ渡す。本人近況のPR・headは初読一覧の`outside_scope`で確認できる。`finalizer_run_id`を省くと当該CI実行・attemptに対応する失敗runを1回探す。許可を後で記入した場合は`Publication head <head> (PR #<番号>)`の実run IDを渡す。`latest_main_requires_fresh_ci`は、種別・PR・head・CIが一致した失敗ログに基づく。`tested_main`と`current_main`は停止時の値なので、現担当と最新の実行状況を照合して上の手順で復旧する。

朝編集は、日次メモ・候補表（`docs/DAILY_EDITORIAL_BRIEF.md`・`docs/EDITORIAL_IDEAS.md`）を確認したら、同PR本文の既存引継ぎ欄に次の許可を1つ保存して読み戻し、公開可能なPRをreadyにする。既刊1件を新たに動画選抜する場合は、採用済み写真と3字幕を実際に照合し、この許可に `"broadcast_slug":"対象の実slug"` を加える。

```text
<!-- ordinary-editorial-merge
{"version":1,"approved_head":"<確認したheadの完全SHA>","authorized_by":"<保存したGitHubのlogin>","editor_run":"<担当の実run ID>","merge_after_ci":true}
-->
```

GitHubが許可を保存した編集者・現head・最新main・CIを照合して通常統合する。文書更新は本番revisionを照合する。動画選抜は、既刊1本の `broadcast_feature` の有効化と、`content/broadcasts.json` への同じ記事SHAの3字幕の追加を検査する。統合後は既存の無料動画処理と本番検証へ渡し、配信は動画commitのMP4・VTTで確認する。mainやheadが進んで許可が失効した時は、同PRを更新・再確認する。これらの範囲を超える通常統合は、既存担当が `readValidationStatus` と現main差分を確認し、CI成功後に `merge_pull_request` へ `expected_head_sha` と `merge_method: merge` を渡す。

通常統合のPRに対応外ファイルを通すための`publication-finalize`許可を付けない。現headの必要CIと既存統合条件を満たして通常mergeし、返却merge SHAに対応する既存の本番確認へ進む。放送室は既存動画処理の最終commit・MP4・字幕の配信まで追い、統合だけで完了としない。

待機で終了する場合は、同PRの既存引継ぎへ現head・実CI/run参照・未完工程・次操作・次に受け取る既存担当1人のtask IDと受取条件を保存・読み戻す。対応する既存の機械処理へ渡し、機械処理対象外の次操作は上記の既存回収担当から次の通常枠を持つ1人に指定する。受取担当は新規作業より先に同PRを照合する。担当や工程を確定せず「元担当へ返す」「次回確認」だけで同じ未完を持ち越さない。

新しいタスク・実行枠・Work/Codex起動・会話・重複PR、短いpoll、定例再実行、force push、guardの緩和は行わない。受付・統合・本番確認を区別し、実状態と次操作を既存結果に短く残す。設定保存や手動回収だけで、定期実行の`no_update`原因の解消やChatへのモード切替を主張しない。

### 未着手を未完報告だけで持ち越さない

画像回収では先に同じ記事・特集の候補を確認する。GitHubに原本があれば、クラウドから固定コミットの[記事候補](NATIVE_IMAGE_BYTES.md#install-a-reviewed-candidate-in-its-existing-publication-pr)・[週刊写真](IMAGE_CANDIDATE_RECEIVER.md#reading-a-saved-weekly-original)を読み戻し、同じ計画で検品・採否・公開確認まで進める。Macのロック解除や起動を待つ工程はない。

新規生成時は、生成器が[その回に返す形式](NATIVE_IMAGE_BYTES.md#choose-the-actual-return-type-before-generating)に合わせ、同じ受取経路で既存PNGの保存・読戻しを先に試す。作業ファイルで受け取る場合は、そのクラウド実行に割り当てられた共有場所を使う。[週刊の事前確認](NATIVE_IMAGE_BYTES.md#weekly-original-transport)では読取専用の原本と直接返るPNGも扱える。画像を受け取れない場合も、初読に合格した本文と適合する代替画像で記事の公開を続ける。確定記事の新計画は`prepareArticle`で実commitから作り、既存plan・claim・checkpointがあれば元の工程を続ける。

失敗・時間切れの引継ぎは、現記事SHA、元plan/原PNG/候補/claim/checkpointの実参照、試した操作と実エラー、次の具体操作、同じ担当を残す。「PNG検証未完」「能力不足」「次回確認」だけで終了しない。同じ記事SHA・工程を2回続けて進められなければ、再生成せず、実証したツール・認証・保存の故障だけを既存の障害修理担当へ渡す。未着手の場合はその旨を残し、次回はその操作から始める。

結果では、担当工程の終了、CI・配信への引継ぎ受付、本番確認済みを区別する。必要な本文・画像確認が済んだ後のCI待ちは下記へ渡して終了できる。実作業を行っていないことを機械への引継ぎと呼ばない。

### 初読待ちPRの入力

既存reviewerは、最新mainの完全SHAに固定した `scripts/publication_review_context.js` をCodeMode内で取得し、`PublicationReviewContext.read`で初読待ちの入力を用意する。GitHubの生応答はCodeMode内に捕捉し、全記事JSON・PR本文・作者の自己評価を先に会話へ表示しない。

```js
const R = new Function(helperSource + "\nreturn PublicationReviewContext;")();
text(await R.read({fetchFile, fetchRepository, ref: mainSha, limit: 3}));
```

複数PRが並ぶときは、最古のPRを先に調べ、未照合の番号とheadを `uninspected_prs` に返す。今回の初読・未完の一覧を確定するまで、そこにある各 `target` を同じ固定mainの次のセルで `R.read({fetchFile, fetchRepository, ref: mainSha, target, limit: 残りの初読件数})` に渡す。残り0なら本文を返さず未読の参照だけを残す。各セルの `attention` も合わせて引き継ぎ、main・対象PRが変われば最新の一覧で照合し直す。写真待ちの照合は全対象の初読後に一度だけ行う。承認済みPRで `handoff_status_required` が返った場合は既存の `readHandoffStatus` でCIと公開段階を確認する。

`fetchFile` はGitHubの `fetch_file`、`fetchRepository` は同じ接続の `fetch({url})` へ束縛する。helperはDraftを含むopen PRを列挙し、PRの分岐点と固定headから対象の公開文だけを返す。近況・写真特集・放送室等の対応外を含む明示未完は、上記「既存PRの停止・公開待ちの回収」で別途照合する。上限外の対象、未対応の変更、古い承認や取得失敗を対象0件へ置き換えない。承認済みのCIは同じPR・headの `check.yml` 実行へ結び付ける。CI成功でも未統合なら公開処理の確認対象として残し、独立初読を重ねず、既存finalizerの進行・失敗・未確認を区別して同じ引継ぎから続ける。進行中の処理へ重複着手せず、確認なしに再実行しない。`empty`は初読待ちと写真引継ぎの双方を確認した結果とし、open PR数は`open_pr_count`を使う。`photo_recovery.status`が`lookup_required`なら次のCodeModeセルで`R.readPhotoHandoffs({fetchRepository, fetchFile, ref: mainSha})`を実行する。`after_first_read`は独立初読後に同じメソッドを使う。`selected[].ready_candidate` が返れば、同じ回で[写真の公開手順](NATIVE_IMAGE_BYTES.md#publish-a-reviewed-photo-after-the-article-has-merged)を実行する。他の候補は[画像の採用条件](VISUAL_OPERATIONS.md#画像の採用条件)に従う。

各実行でこのhelperを実取得・実行し、取得完了JST・固定main SHA・open/selected/pending/attention/machine_pendingの件数を結果へ1行残す。初読helperの対象0件でも取得証拠を残し、上記共通回収節の対応外を含む明示未完と担当工程を別途照合する。対応する未完もなければ終了し、正常素材の再検品や不要な画像生成をしない。未実施は未実施、取得不能は失敗した操作と実エラーを記録し、前回結果や不明な状態を0件にしない。結果記録のためだけのPR・コミットや新しい台帳は作らない。

これは読み取り入力の整理であり、独立初読の合格・画像採否・所有権・公開許可を代行しない。公開文を実際に初読した後で同PRの作者説明と元runを照合し、下記の既存guardと公開手順へ進む。headが動いた場合は新しいheadで取得し直す。結果だけから「今回のreviewer定期実行が成功した」とは判断せず、実際のrunと公開処理の結果を確認する。

### 既存PRの公開状態の確認

独立初読を済ませた後、作者のcheckout不足などで機械検証が未実施として引き継がれたopen PRは、同じhelperの`readValidationStatus`で既存CIを1回照合できる。Draft・未承認でも使えるが、初読入力の`read`とは分ける。引継ぎに `ci_run_id` があれば渡す。未記録なら省略すると、helperが現headの最新 `check.yml` を取得して同じPRへの紐付けを照合する。

```js
text(await R.readValidationStatus({fetchRepository, ref: mainSha, pr, head}));
```

記事読込み・予定日JSTの配分・公開文テストが未確認の場合だけ、同じ呼出しに `editorial_day: "YYYY-MM-DD"` と `fetchJobLogs`（GitHubの `fetch_workflow_job_logs`）を渡す。`evidence.ci.editorial_checks` は該当stepの実出力から日付・本数・成功した公開文テスト数を返す。現head・対象日が一致すればその結果を引き継ぐ。

`ci_verified`は、同repo・PR・headの最新run/attemptと実test job、形式確認・Python検証stepの成功が一致した証拠で、作者のローカル検証成功を意味しない。検証した `base_sha` と固定mainとの一致を表す `base_matches_main` を返す。版が異なる場合は差分と既存の統合条件を照合する。`ci_pending`・`ci_failed`・取得不能などの`attention`を区別し、取得不能・skipped・古い成功を完了へ置き換えない。初読・画像採否・公開許可は代行せず、同じheadで済んだ機械検証を再起動するためにも使わない。

同headの初読・公開許可を保存済みの`news`・`market` PRは、同じhelperの`readHandoffStatus`でCI・finalizer・本番検証を1回照合する。明示された未完の引継ぎや`publication_unverified`がある時だけ使い、公開済みの過去PRを毎回調べ直さない。コード・放送室など通常統合のPRや、近況・写真特集へこの補助確認を必須化しない。

```js
text(await R.readHandoffStatus({
  fetchRepository, fetchJobLogs, ref: mainSha,
  pr, head,
}));
```

`fetchRepository`は前節と同じGitHubの`fetch({url})`、`fetchJobLogs`は`fetch_workflow_job_logs`へ束縛する。`ref`と`head`は実取得した完全SHAを渡す。統合済みのニュース・市況・本人近況・週刊写真特集は、前の担当が終了してもPR番号とheadからGitHub上のCI・統合・本番照合の各runを取得できる。候補が複数ある場合や一覧が不完全な場合は、そのPRの引継ぎに記録された実run ID（`ci_run_id`・`finalizer_run_id`・`verification_run_id`）を指定する。証拠が揃わなければ`attention`として引き継ぐ。

helperはGitHubの生応答と完了ログをCodeMode内で処理し、対象PR/head、実CI・最新attemptのjobs、統合結果、merge SHAと本番revisionの対応を小さな状態と実run/job参照にまとめる。`ci_pending`・`finalizer_pending`・`verification_pending`は待機段階、`attention`は失敗または未確認の具体段階を示す。`verified`はこの引継ぎの配信検証に限り、写真の新しい目視採否や定期タスクの復旧を意味しない。`photo_adoption: not_assessed`を保持し、写真の採否・完了は既存の別確認へ残す。未取得・古いattempt・skipped・無関係な成功を公開完了へ置き換えない。1回のsnapshotから待機・書込み・再起動・自動承認は行わず、必要な確認と現担当の次操作だけを既存結果に残す。

### CI・公開待機の引継ぎ

長いCIをGPTが繰り返し照会しない。現在の変更担当が必要な本文・実画像の確認を終えた後、同じPR本文の既存引継ぎへ、`scripts/publication_finalize.py --print-handoff`が出す`publication-finalize`ブロックを1つだけ保存する。CLIがない場合も同じJSON形式をGitHub接続で保存できる。統合済みPRの引き継ぎ追記では配信検証を再起動しない。現行の本番でその統合版の検証が欠けている場合は、既存の承認ブロックをいったん外して保存し、同じ承認を戻すと再照合できる。

`kind`は`news`・`market`・`cast_story`・`photo_issue`、`approved_head`は確認した完全40桁、`authorized_by`は実際の書込担当GitHub login。`author_run`と`reviewer_run`は実在する実行参照（例：`chatgpt:`に当該チャットUUIDを続ける）で、URLや架空のIDを作らない。`first_read: passed`と`merge_after_ci: true`を明示する。ニュース・市場記事は作者と独立reviewerの参照を分け、変更記事の現在の指紋を`article_sha256`へ全件残す。近況・写真特集は従来の同じ編集担当の確認でよく、余分なreviewerを増やさない。初読・現headの承認を保存・読み戻せたPRだけ、`draft: true`ならGitHub接続の`mark_pull_request_ready_for_review`（CLIは`gh pr ready`）で下書きを解除し、`draft: false`を読み戻してから機械処理へ渡す。

本文を変えないニュース画像だけのPRも`kind: news`とし、対象slugと現本文の指紋を`article_sha256`へ記載し、元記事作者・独立reviewerの実在する実行参照を引き継ぐ。`content/articles.json`の書換えや架空SHAで引継ぎを作らない。

既存の公開検証workflowが、CI成功とPR本文の許可の両方が揃った時だけ処理する。公開repo・書込担当・同一repoのmain向けPR・現在head・成功CI・所有権・最新mainとの整合・履歴保護を再確認し、同じheadを通常統合する。コード・workflow・未対応ファイルを含むPRは対象外。headが変われば旧許可は失効し、再確認するまで進めない。通常CIはread-onlyのままで、既存公開検証とは並行制御を分ける。

許可の保存と再読後、対象PRの待機は「CI・公開検証へ移譲済み」として終了できる。本人近況の移譲では同じ実行の[週刊写真の処理](#7人の近況)を続ける。定例のCI再実行、短いpoll、待機だけのCodex依頼をしない。統合後は返却されたmerge SHAに対し、finalizerやmain更新が起動した既存の本番検証を先に照合し、同SHAの検証が進行中または成功済みなら重ねて起動しない。必要な検証が未起動と実確認できた場合だけ、既存の本番検証をそのmerge SHAで明示実行する。取得失敗・無関係なrun・skippedは未起動の証拠にしない。受付・統合・実配信は別状態であり、実配信の証拠がない時は公開完了と書かない。失敗は同じPR・workflowの失敗箇所と現担当を次の既存枠で回収し、新しい監視タスクを作らない。

### 7人の近況

本人枠では近況と週刊写真を別々に完了判定する。日次入力の取得時に週刊用の生成器・原本読取手段の有無を確認し、近況PRのCI待ちをせず同じ実行で `producer_next` を処理する。近況の公開は写真不足で止めない。近況PRを作る時は本文の承認欄の外に、週刊の確認状況を1行添える。例は「週刊：生成器なし」「週刊：原本読取未確認」「週刊：保存試験 bind_tools で read_candidate_png 不足」。その時点の観測だけを記し、完了待ちや追記専用の更新はしない。本人枠の最終結果に「週刊／確認した予備数／今回の受領数／次操作」を1行残す。進めない場合は、実際に不足する機能または失敗工程とエラー名を入れる。保存先のURLや原本IDは含めない。記録だけのPR・コミットは作らない。

日次入力は`scripts/cast_story_context.js`の`read`で本人分だけを取得する。helperと入力は同じ完全main SHAへ固定し、GitHubの応答はCodeMode内で捕捉してから使う。当日分の投稿記録があれば、当日のID・未来時刻の件数・照合元を返す。週刊の本人宛て引継ぎは投稿の有無にかかわらず同じ応答に含まれる。未投稿なら本人設定・直近3投稿・写真候補の説明と出典を読む。選んだ1枚の保存パスと版付きURLは、その候補を`C.photoLocation(photo)`に渡して取得する。

```js
const C = new Function(helperSource + "\nreturn CastStoryContext;")();
const Q = new Function(quotaSource + "\nreturn PhotoGenerationQuota;")();
const queueKey = "weekly-originals:" + mainSha + ":" + modelId;
store(queueKey, null);
const daily = await C.read({fetchFile, fetchRepository, inspectWeekly: Q.inspect, ref: mainSha, modelId,
  keepOriginals: packet => store(queueKey, packet),
  now: new Date().toISOString(), skipIfRecorded: true, compactPhotos: true});
store(queueKey + ":supply", daily.weekly_handoff.supply);
text(daily);
```

`fetchFile`は実際に露出したGitHubの`fetch_file`へ束縛する。`story_records_only`は当日記録の照合、`metadata_only`は投稿準備用のメタデータ照合を示す。どちらも実画像と本番配信は未確認。`open_prs: unknown`を0件とせず、本人のPRだけ別に確認する。当日既刊があれば追加しない。新規投稿は返却された `source.story_path`（本人専用ファイル）へ原文を1件追記し、そのファイルの `blob_shas` を照合して通常のPRへ進める。CLIの `adopt_cast_story.py --write` も同じ場所を使う。採用時は下記の既存原文・写真照合を通す。

同じmainの `scripts/photo_generation_quota.js` を `quotaSource`、GitHubの `fetch({url})` を `fetchRepository` に渡す。近況掲載済みでも `weekly_handoff.supply.producer_next` を確認する。`check_stock_then_probe_if_low` は既知候補・並行作業と在庫を確認し、不足時は同じ本人枠で保存試験と週の予約へ進む。新作1枚の受取後は[原本の分割保存と読戻し](NATIVE_IMAGE_BYTES.md#photo-original-handoff)の `transferOriginalStep` を使い、確認前に次を生成しない。本人名を含む候補枝のheadは探索用で、在庫数や採用の証明にはしない。未完予約は前週の `carry.pending`、当週の `pending` の順で同じIDから回収し、上限到達なら既存原本だけを扱う。台帳未検出は消費0を意味しない。読取失敗時は該当台帳を再確認する。補充時は[在庫と原本受渡し](EDITORIAL_LOOP.md#写真ストックと制作量)に従い、保存試験・予約を通してから1枚ずつ進める。

週刊引継ぎの `[原本・JPEG照合済み]` は原本とJPEGを実際に読み戻し、双方のSHAを確認した検品記録の固定リンクにだけ使う。`weekly_handoff.reserve` はこの候補のうち既刊・保留を除いた番号と6枚・10枚までの不足を示す。本人の全在庫とは別。枝先が変われば差分と現物を照合し直す。6枚揃えば本人コラムとともに編集へ渡す。

本人宛ての固定原本一覧がある場合、`weekly_handoff.originals` は掲載台帳と照合した参照数を返す。既存予約・保存済みの同じSHAを先に照合し、未着のものだけ `load(queueKey).files` から選ぶ。`materialize_verified_reference` は[Libraryからの回収](NATIVE_IMAGE_BYTES.md#blocked-photo-file-reference)へ、`look_up_original_names` は新しく参照できる原本のファイル名とSHAの照合へ進む。`match_new_exports_only` は過去に照合済みで取得できなかった参照。新たに届いた原本があれば先に照合し、なければ同じ探索を繰り返さず補充判断へ進む。IDや番号の推測、原本参照のログ出力をしない。`unverified` は元の引継ぎを確認。受領後の照合には固定commitを使い、参照数を在庫や生成許可に換算しない。

応答の `weekly_handoff.status` が `found` なら、近況が当日公開済みでも `handoff` にある本人の次操作を同じ枠で続ける。`not_listed` は明示された本人宛ての行がないことを示し、在庫数は未確認。`unverified` は `reason` と[週刊の引継ぎ](DAILY_EDITORIAL_BRIEF.md#weekly-stock-handoff)を照合する。本人の太字見出しに本番プロフィールをリンクすると、既刊時は人物カタログの読取を省ける。従来の人名表記は同じ版のカタログで照合する。

人物別の既存制作タスクが、自分の近況をJSTで1日1件ずつ投稿する。開始枠は以下とし、実際の公開時刻を記録する。遅延分の一括投稿や過去時刻への書換えはしない。日次近況は検品済み本人写真を使い、写真ストックはEDITORIAL_LOOP「写真ストックと制作量」の在庫基準と既存週上限に従い、同じ既存枠内で補充・受渡しする。グラビア編集は特集を担当し、本人タスクの正常な近況を重複して書き直さない。

| 人物 | 毎日の開始枠（JST） |
| --- | --- |
| 凪野さや | 07:15 |
| 汐羽りお | 09:15 |
| 花瀬みお | 11:30 |
| 桐谷すみれ | 13:45 |
| 天音ひかり | 15:45 |
| 白峰ゆき | 18:15 |
| 月城れな | 20:30 |

当日の本人既刊または担当PRがあれば新規作成せず、未完了の同じPRだけを継続する。近況の完了と、在庫基準による写真ストック補充・明示未完の既存原本の保存や受渡しは別に判定し、近況が公開済みという理由だけで写真作業まで終了しない。写真の週上限・停止条件と、受領済み候補の再転送禁止はEDITORIAL_LOOPの正本に従う。元の本人原文と正確な既刊カット参照が必要で、説明しかない画像参照を推測で埋めない。日次近況のための画像・動画生成は行わない。
## 着手と公開

1. 最新main、`AGENTS.md`、自分と関連担当の直近結果、未統合PR・実行中CIを確認する。前回の未完了作業を先に片付け、同じ記事・ファイルの重複PRを作らない。コマンドを使う前に、下記「実行環境の準備」で今回の実行環境へ入力ファイルを用意する。
2. 発行は上表の予定枠のJST日時と既刊・PRを照合する。**1枠1本**とし、同じ枠で公開済み記事・未統合PR・公開待ちが1本でもあれば、その枠に別記事を追加しない。遅延や再試行を別枠として二重発行せず、未完了分を先に復旧する。方針切替前の同日既刊が通常本数を超えていても削除せず、その日の新作は追加しない。見送り分の後日補充もしない。未公開で遅れた原稿は原予定枠を`publication_slot`へ残し、`published_at`は公開へ進める時点の実JST時刻にする。`fiction_at`も既存仕様どおり同じ月日・時刻で年だけ5年後へ合わせ、予定枠・実際の公開日・架空の演出日を混ぜない。改稿はslug・出典・元資料の日付・架空日・初回公開日時を保持し、`modified_at`だけ実際の更新日時にする。
3. 新作・改稿の原稿は、画像生成前にEDITORIAL_LOOPの「公開前の6点」で読み直し、理解に迷う箇所を解消してから次へ進む。専用ブランチで必要な変更と回帰検証を行い、PRの最新headのCI・履歴保護を通す。統合直前に最新mainと並行変更を再確認し、独立した初読と必要な修正・CIを終えた現担当が安全に統合する。失敗の無視、強制統合、force push、テスト無効化はしない。
4. 本番revisionと対象URL・画像等の実配信を照合する。PR作成、CI成功、main統合、実配信を区別し、未反映は既存権限で原因を調べる。静的プレビューのAPI未接続を本番障害としない。
5. 読み取り検証か `?analytics=off` を使い、確認操作を読者のPVとして成果に含めない。画面・実画像を見られなければ未目視と記す。

公開する内容がない点検では、理由を短く残して終了する。PR数、規則の追記数、生成数、同じ障害の再報告を成果にしない。

### 実行環境の準備

別チャットの作業パスや前回の一時ファイルは、今回も存在するとは限らない。最初に今回使えるコード実行・ファイル書き込み手段と作業場所を確認する。専用checkoutがある場合は、実際のHEADが取得した最新mainの完全なSHAと一致すること、作業ツリーと必要ファイルの実在を確認し、他担当の変更を上書きしない。改稿の検証ではそのmainから作った担当ブランチの変更内容も確認する。

原稿を初読へ移譲する前に、今回の記事を含むデータを`python3 -c "from scripts.build import load; load()"`で形式確認する。`fiction_company`は企業・自治体・団体など本文に登場する架空主体を記録する欄で、検索用の描画にも使う。必須欄が欠けていれば示された記事と欄を同じ原稿で修正する。実行できない場合は実際に不足する入力・操作を引き継ぎ、検証成功と扱わない。

**checkoutのないGPTは、執筆前の担当面と直近7本を既存の本番確認から読む。** 最新mainの完全なSHAから [PublicationReviewContext](../scripts/publication_review_context.js) を読み込み、`readEditorialGuidance({fetchRepository: github.fetch, ref, day})` にそのSHAと発行枠のJST日付を渡す。`verified` の `report` が、その版の掲載データで計算した配分と直近7本の見出し・要約。確認時の当日・翌日分があり、指定日の分だけを読む。原稿追加後の検査はその変更を含む版で行う。

該当日の資料が取得できず、GitHubからPython実行先へファイルを渡せる場合は、次の2ファイルで直接確認する。

1. 最新mainの完全なSHAを1つ取得し、そのSHAに固定して `scripts/editorial_mix.py` と `content/articles.json` をGitHub接続から取得する。Contents APIなら `https://api.github.com/repos/RollNuts/mihassei-news/contents/<path>?ref=<完全なSHA>` を使い、2ファイルを異なるrevisionから混ぜない。
2. 取得したUTF-8文字列を、利用可能なファイル書き込み手段で今回の専用フォルダーの `scripts/editorial_mix.py` と `content/articles.json` へそのまま保存する。コード実行内で取得結果を捕捉できる場合は、文字列をモデル本文へ転記せず `apply_patch` 等へ直接渡す。JSONを再保存して整数や内容を変えない。
3. 同じ実行環境で2ファイルの実在を確認し、そのフォルダーを作業場所にして `python3 scripts/editorial_mix.py --check --day YYYY-MM-DD` を実行する。日付は今回の予定枠のJST日付。終了コードと `desk_next`・本数・分類の実出力を残す。ファイル不在なら配置を直してから再実行し、不在のまま同じコマンドを繰り返さない。

この2ファイル構成は配分確認専用で、完全なcheckoutではない。`visual_review.py`、本文差分、放送室の `--health` / `--plan` は関連モジュール・設定・画像等も読むため、必要な内容がそろった専用checkoutで実行する。そろわない場合は、GitHub接続で現在のソースと該当する既存Actionsの実結果を確認し、直接実行・Actionsでの確認・未確認を分ける。放送室は既存 `auto-motion-clips.yml` のvalidate jobにplan/healthがあるが、取得したrunの実checkout SHAと関連入力を照合し、古い結果を現状態にしない。状態確認のために生成・publishを起動しない。

実行手段自体がない場合は、ファイル不在と区別して不足する能力を示し、GitHubで可能な差分・採否・候補回収を続ける。準備手順の追加や別チャットでの成功だけで定期workerの復旧済みとはせず、実際の次回runの結果で確認する。

### 本番確認の代替経路

記事・近況・市況・週刊特集の掲載確認には、まず対象の統合SHAにある既存の `Photograph completion` checkを1回読む（`/commits/<SHA>/check-runs?check_name=Photograph%20completion&per_page=1`）。完了した `github-actions` の当該checkで `head_sha`・`output.text` 内の `checkout_sha`・`verified_targets.served_sha` が統合SHAと一致し、対象slugまたは近況IDが該当欄にあれば、その実行で本番確認済み。写真待ちの件数・採否は別欄を読む。対象や記録が欠ける場合は下記の実run・対象URLを照合する。

タスクの実行環境から本番へ直接接続できない場合は、既存の読み取り専用 `.github/workflows/verify-public-photos.yml` の実行結果をGitHub接続から回収できる。新しい監視タスクを作らず、次の証拠をそろえる。

- 対象main SHAのrunは `https://api.github.com/repos/RollNuts/mihassei-news/actions/runs?head_sha=<完全なSHA>&per_page=20` からeventを限定せず探す。通常pushと、既存finalizerからの `workflow_dispatch` を含め、workflow pathが `.github/workflows/verify-public-photos.yml` であること、head SHA、実際の `check` jobを照合する。`fetch_commit_workflow_runs` はPR実行限定のため、この本番確認には使わない。先頭のrunやskipped実行だけを公開の証拠にしない。
- 本番revisionの待機が期限に達したときは、受取時に `GET /repos/RollNuts/mihassei-news/commits/<対象mainの完全SHA>/check-runs?check_name=Workers%20Builds%3A%20mihassei-news&filter=latest` を1回照合する。Cloudflareのビルド結果はActionsの待機終了後に届くことがある。`head_sha`・check名 `Workers Builds: mihassei-news`・`app.slug=cloudflare-workers-and-pages` が一致する公式結果で、失敗時は `details_url` の本番ビルドを既存のサイト日次担当が調べる。結果未着・実行中ならその状態を残し、成功時は下記の本番revisionと対象URLの配信を確認する。
- jobの実stepが成功し、ログの本番revisionが対象SHAと一致することを確認する。docs-only祖先を許容した結果なら、その差分証明も残す。run全体のsuccessやPRのCI成功だけで完了にしない。
- 対象slugの `Public article OK`、変更した画像・図の検証結果、必要な共有画像の対象を確認する。現行 `check_live.py` の本文確認は最新10記事、`check_share_cards.py` は選抜したカードの確認であり、対象外まで検証済みにしない。ログに含まれない対象や変更素材は、直接の取得・対象を指定した検証・次担当での確認を未完として残す。
- 結果は「Actionsで実配信検証済み」と「今回のブラウザ目視」を分けて記録する。取得不能・実行中・対象外を0件や本番障害へ読み替えない。取得不能なら失敗した取得操作を残し、実行中なら同じrunの完了を確認する。対象外は対象を指定した検証へ引き継ぐ。

同じ本番検証の`report_photo_health.py`は、既存のActions summaryとJSONへニュース・市況・写真特集・7人の近況の掲載記録も出す。最古の未完了号と固定順の次担当、人物別の最新実投稿・前日の掲載数を既存担当の未完照合に使う。ニュースは前日の元枠と別日枠の遅配を分け、市況は直近掲載日の予定時刻と実掲載時刻を並べる。欠枠を見つけた担当は同じ枠のPR・見送り記録を照合し、遅配分を当日枠へ数えない。これは固定checkoutの観測であり、定期runの成功・当日枠の期限超過・休場日・写真在庫を推定しない。`unavailable`を0件へ変換せず、本番配信は上記のrevisionと実checkで別に確認する。

同じworkflowの末尾にある `Report photograph completion separately from delivery checks` は、checkout SHAに対応する画像選択・写真待ち件数・対象slugと次の操作をSummaryと `live-photo-health-<run_id>` artifactへ出す。記事・共有カードの配信結果と写真の完了を別々に読む。`photo_followup_counts` は写真向け記事だけの未完了で、意図的なイラストも含むJPEG全件の `missing` とは異なる。現在の記事SHAに一致する保存済み不採用理由は、簡潔なJSONとartifactの `photo_followup[].rejection_evidence`、またはSummary・jobログの `Saved rejection` から画像SHA・確認日時・元runと合わせて引き継ぐ。これは現素材の選択結果であり、新しい目視採用や全記事の本番表示確認ではない。正常な代替画像での公開は継続し、写真待ちは既存の回収担当が引き取る。

## 画像・動画の担当を重ねない

担当への移譲と直近結果の確認は、ChatGPTのスケジュール画面から開く現タスクの会話を入口にする。同名の旧手動チャットへ重ねて依頼せず、会話名だけで実行先を決めない。

- 通常の執筆・判断・独立初読・記事公開はGPTが中心となり、写真も現環境で実行可能な工程を担当する。画像担当を移す必要がある時だけ、現記事SHA・画像SHA（あれば）・候補/run/claimの実参照・不足する能力・同PRを既存引継ぎへ1回渡す。ほかの記事の検品在庫を各発行枠で毎回取り直さない。
- ChatGPTタスク `6afd025e80a08190b93269882fc89609` が通常の画像工程を担当する。実行先と会話の継続設定はAutomationsの実設定で確認し、本文指示へ「新しい会話」と書いただけで切替済みとは扱わない。会話履歴に依存せず、同じPRと保存済み候補から未完了を継続する。保存経路が使えない候補も同じPR・既存引継ぎへ保持し、障害修理の依頼は上表の担当範囲に従う。保存済み候補を先に回収し、元の来歴・整数seedを保持する。Nativeの成功経路を使い、CPUは明示slugの手動レビュー補助として先行自動生成しない。
- GPTの公開後レビューは上表の既存枠で行い、明示された初読移譲は同じPRで引き取る。Mac電源OFF・利用枠不足・取得不能でも適合する代替で記事を継続し、同じ引継ぎで待つ。設定保存をGPTだけの全自動運転成功とは扱わない。
- サイト日次担当は、自分が引き取った停止PRの未完工程と、既存の画像引き継ぎで対象・次の操作が明示され担当PR・実行中runがない案件だけを扱う。月曜の週次編集では不一致と再発を点検し、現在の記事・画像SHAに一致するacceptedは、新しい不具合がなければ再承認しない。
- 目視採用・不合格の記録は `VISUAL_OPERATIONS.md`、動画のplanと待ち理由は `MOTION_CLIPS.md` に従う。未生成・未検品・不合格は区別し、画像/動画待ちでも合う代替画像で記事を発行する。
- 本文の対象抽出・上限外の持ち越し・確認件数は[EDITORIAL_LOOPの公開後レビューの対象と持ち越し](EDITORIAL_LOOP.md#公開後レビューの対象と持ち越し)を正本にする。観測mainと全文確認したslug・記事SHAを分け、古い公開日の本文改稿と未確認の持ち越しを落とさない。未解決は `slug／待ち理由／次の作業と担当` を残す。前回から条件が変わらない不合格や利用枠待ちを毎時再生成しない。生成0件・idle・skipped、OFFの空一覧、生成済み、本番配信済みを同じ成功にしない。旧画像の指紋・seed・reviewを書き換えて待ちを解消しない。
- 画像回収の時間切れ・取得不能は、このチャットの結果と`DAILY_EDITORIAL_BRIEF.md`の画像引き継ぎへ、記事・画像SHA、run ID、失敗箇所、次の操作を最大3行で残す。他担当の編集メモを保持し、次の回収枠・サイト日次担当が新規改善より先に引き取る。完了した自分の引き継ぎは整理し、時刻だけの更新を作らない。

## 維持する境界

- 追加費用0円。有料AI・画像・動画API、GPU、追加クレジット、有料データ、広告、新規従量課金、有料プラン変更はしない。
- 過去の9枠の`publication_slot`と既刊、承認済みX配信、正史、予測条件、読者データを維持する。現在の発行枠への減便を理由に履歴や検証上の旧枠を削らない。担当外の投稿・予約・台帳・他タスク・実行時刻・OFF設定を変更しない。停止中の漫画・旧シュールネタ・ネタ画像を再開しない。
- Macの稼働は実機の状態で確認する。コードや設定済みというだけで稼働と断定せず、停止・負荷・容量保護を解除しない。
- PVは表示回数。匿名ブラウザ数・実人数・読了・面白さ・Xインプレッションとは別。時点・対象期間・経過時間・単位を添え、未取得や計測開始日の一部を0や一日分にしない。少数データから改善の因果、収益、ファン獲得を断定しない。
- 読者画面は読む・探す・保存する・共有するための情報に絞る。内部手順、改善宣言、自己採点、運営者向け説明を載せない。創作表示、出典、必要な計測・保存説明は適切な案内ページに短く残す。

## 結果の残し方

「実際の問題／変更または変更不要／PR・検証と本番状態／次の作業」を短く報告する。Xは即時送信受付・予約受付、provider上の送信状態、実公開URLを区別する。取得不能な状態を埋めず、同じ保留の全文を毎回繰り返さない。新しいログや管理機能を増やす前に、既存の引き継ぎ・台帳で足りるか確認する。
