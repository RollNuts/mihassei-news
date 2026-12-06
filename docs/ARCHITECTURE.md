# Technical overview / 技術構成

開発者と保守担当者向けの実装上の要点です。担当・重複防止・公開完了の共通手順は[OPERATIONS.md](OPERATIONS.md)、変更履歴はPR・コミットを参照してください。

## 全体像

```text
content/articles.json ──┐
                         ├─ Python scripts/build.py ── dist/ (HTML / CSS / JS / RSS / OGP)
content/serials.json ────┘                │
                                         └─ Cloudflare Workers Static Assets
                                              └─ /api/* → src/worker.js
                                                         └─ SQLite Durable Objects
```

- 記事の本文、アーカイブ、連載、検索導線は静的生成。読者APIが停止しても本文は閲覧可能。
- AdSenseの広告スクリプトは、独自の読み比べ解説を掲載した検索対象の通常ニュース本文に限定する。`content/reading_pairs.json`の2本と両方の引用箇所がそろう場合だけ、一面・各記事で組を案内する。改稿で引用が消えた組は再確認まで解説と広告を外す。検索への掲載可否とは別条件とし、市場面は全文を広告なしで配信する。所有確認メタタグと`ads.txt`は維持し、この出力制限をサイト全体の審査対象除外やGoogleによる承認とは扱わない。
- 通常のビルドは外部AI生成APIを使いません。画像生成は独立した任意の処理です。
- `veripsa.com`の公開先はCloudflare Workers Static Assets。GPTで作った記事・写真もGitHubの`main`から同じ本番へ配信する。OpenAI Sitesで別作品や編集用ボードを作る場合は、そのSites用URLを使い、新聞のドメインを割り当てない。GitHub Actionsでテストと公開後の読み取り検証を実施。
- Cloudflareのビルド監視は含むパス`*`・除外`docs/*`、非本番ビルドはOFF。公開SHAがmainより古くても、祖先関係と差分が`docs/`だけだとGitで証明できる場合に限り同じ公開物として扱い、実配信SHAを報告する。記事・画像・コード等の差分は配信を待つ。
- 生成結果は`dist/`。手元で公開するだけならCloudflareアカウントは不要です。
- `build()`内では生成manifest・画像review台帳のJSON解析だけを再利用し、各読込でファイルの識別子・サイズ・更新時刻を照合する。変更時は読み直し、build終了時に破棄する。画像の採否・来歴・JPEGのSHAや寸法は毎回検証し、生成・レビュー処理単独では台帳を常に読み直す。

## データと日時

- 架空ニュースは`content/articles.json`。`published_at`が実際の初回掲載日時で、演出上の`fiction_at`はその年だけを5年進め、月日・時刻・タイムゾーンを一致させます。`source.published_at`は着想元資料の日時であり、紙面日時の基準には使いません。
- 連載は`content/serials.json`。実在の市場データに基づく考察は`kind: analysis`。`scripts/serials.py`の`WITHDRAWN_SERIES`に指定した連載は公開loader・生成から除外し、原JSONと履歴保護は保持する。
- 週刊内の各人の写真特集は`content/photo_issues.json`から既存の`/photo/weekly/<slug>/`へ生成。`scripts/photo_issues.py`が号の固定指紋と画像・採否を検証し、draftは公開出力しない。担当枠・人物設定・編集の正本は[EDITORIAL_LOOPの成人企画](EDITORIAL_LOOP.md#成人の軽い未来企画既存枠)を参照する。 号改訂は`editorial_history`に固定項目の完全snapshot・旧採用/拒否・登録studyを残し、`images[cut].adoption`で移す元/先の号FPとcutを指定する。元native来歴・旧reviewは保持し、同じ固定モデル、原receiptの検証、現号への新しい実画像reviewを要求する。 `accepted_article_photo`はsource記事かつ固定masterの既存JPEGだけを、`article_photo_sources`の本文指紋・生成record・元acceptedのsnapshotと原receiptで照合し、原生成記録を保つ。`master_archive`は同SHAの固定JPEGを指し、通常記事の将来の写真更新から号を独立させる。公開写真は号固有の版付きURLへコピーする。 試作の固定計画はPR外の計画branchへ先に保存し、採用素材を揃えてから公開PRへまとめる。必要な最終CIを保ち、画像途中ごとの全CI・本番buildを増やさない。
- `content/photo_editions.json`の既存合同号は固定の`ranking`と7特集を保持する。新規の`release_mode: daily`は`photo_editions.py`で日曜始まりの`schedule`（文字列seed・正本models配列を一度shuffleしたorder・抽選時刻）を検証し、`features`へ同順の公開済み特集だけを追記する。予定日より前・同じ実JST日の複数人・順序の逆転・他号の特集再使用を拒否し、遅延は実公開日時を保持する。`guard_serial_history.py`はdraft段階からscheduleを固定し、公開済みprefixを保護する。表紙とホームは最新公開の特集、RSSは日次特集ごとの恒久URL、号の更新日時は最新の公開分から導出する。
- 合同の週刊号は`content/photo_editions.json`から`/photo/weekly/issue-NNN/`へ生成し、7人の検証済み特集slugを目次で束ねる。既存の特集URL・画像・固定指紋・PVキーを維持し、号単位の一覧・RSSと特集間の前後リンクを出力する。`scripts/photo_editions.py`が発行日前日までの完全7JST暦日のPVと同点用文字列seed・固定順を扱う。履歴窓のAPIは`photoPopular=1&photoEnd=YYYY-MM-DD`でversion・窓・coverage・truncationを照合し、旧rolling応答を流用しない。
- 写真の人物紹介は`/photo/models/`と各モデルのプロフィールへ生成し、検証済み公開号だけの枚数・写真グリッドを表示する。公開号の表紙を優先し、独立プロフィール写真は`photo_profile_portraits.py`で原本・採否・SHAを検証する。未掲載・写真なしのプロフィールはnoindexとし、非公開の容姿指示や体型値は出力しない。
- 週刊ランキングは`/api/engagement?view=public&photoPopular=1`の7日実測PVを既存DOから読み、公開号だけを表示する。ストーリーは人物ごとの`content/photo_stories/<model_id>.json`と従来の`content/photo_stories.json`を`photo_stories.py`が掲載号・人物・画像SHAと照合し、検品済みの写真を参照する。音声は操作後に日本語の端末内SpeechSynthesisだけを使い、外部音声通信・自動再生・音声ファイルの追加保存は行わない。
- 市場の既刊企業連載は資料`sources`、仮説`scenarios`、検証可能な`forecast`を持ち、判定時には結果の根拠を残します。
- RSS、構造化データ、サイトマップでは架空の未来日時を実際の掲載日時として扱いません。
- 続報記事は既刊を上書きせず独立した記事として保存し、任意の `followup_of` に直前の関連記事slugを記録します。親記事が存在し、子記事より先に実公開されていることをビルドで検証し、公開ページでは前後を相互リンクします。
- 詳しい検証基準は[`docs/SERIAL_EDITING_GUIDE.md`](SERIAL_EDITING_GUIDE.md)と[`scripts/forecast_ledger.py`](../scripts/forecast_ledger.py)を参照。

## Xへの読者共有

- 記事の共有ボタンと手動用下書きは `scripts/social_text.py` の `reader_share_text` を共用。検証済みの `x_share_lead` があれば優先し、なければ見出しを使う。要約の断片や定型の問いかけは足さない。紹介文の編集基準は `social-bot/article-picks/README.md` を参照する。
- `#未発生新聞` を必ず1回残し、発見語は共通の `article_hashtags` で最大2個。本文・タグ・リンクを合わせたXの重み付き文字数を検証し、長すぎる紹介文は途中で切らず見出しへ戻す。
- 記事ボタンは `reader_share`、手動デスクは `share_desk` の既存UTMを維持。ボタンはXの編集画面を開くだけで、送信は読者が行う。デスクは公開ビルドに含めない。

## 画像

- 通常の表紙は[`scripts/editorial_covers.py`](../scripts/editorial_covers.py)で生成する記事別SVG。SNS共有用にはPNGを生成します。
- 記事固有の挿絵は`assets/editorial-scenes/`のSVGを本文指紋と照合して採用します。生成JPEGは機械検証に加え、`content/visual_reviews.json`の目視確認が現在の記事・画像に一致する場合だけ公開。未検品JPEGとその派生動画は公開ビルドへコピーしません。日次・週次担当の手順は[`VISUAL_OPERATIONS.md`](VISUAL_OPERATIONS.md)を参照。
- 写真は`content/approved_photos.json`の承認情報、ライセンス、形式などを検証してから採用。不採用の場合は自作表紙に戻します。
- 通常記事の画像読込に失敗した場合は、`assets/engagement.js`が元画像のURLと表示情報を保持してSVGへ切り替える。通信復帰・画面復帰の際に失敗した画像だけを上限付きで再確認し、元画像を読み込めた場合だけ写真と説明を復元する。正常な写真は再取得せず、恒久的な失敗時は代替表示を維持する。`capture_live_mobile.py`の写真検査は読込寸法に加えて期待するJPEGのURLを照合し、SVGへの切替を写真の成功と数えない。
- ローカルのComfyUIによる生成は任意であり、Macが停止していても記事発行には影響しません。詳細は[`MAC_SCENE_SETUP.md`](MAC_SCENE_SETUP.md)。
- 承認済みJPEGから無料CPUとFFmpegで作る**任意の12秒・24fps・3カットMP4**は、検証済みのものだけ表示。旧4秒・12fpsクリップも互換性を維持し、1本450KiB・全体24MiBの上限を適用します。人物自体を動かすAI動画生成ではありません。
- 動画は編集者が選んだ記事だけが対象。トップは最大1本の画面内無音プレビュー、記事ページは手動再生とし、動きを減らす設定・データ節約設定・読者の手動停止を尊重します。記事一覧は静止画のままです。
- 字幕は`content/broadcasts.json`に記事slugと3つの短い文を定義し、ブラウザで`video.currentTime`へ同期。字幕だけの変更ではMP4を再生成せず、静的ビルドで反映します。動画の検証・停止・容量管理の詳細は[`MOTION_CLIPS.md`](MOTION_CLIPS.md)。
- GitHub公開ランナーでのCPU画像生成は実験的な経路です。**定時実行の有効・停止や画質検証は[`FREE_CPU_IMAGES.md`](FREE_CPU_IMAGES.md)を正本として確認**してください。設定済みというだけで画像の品質・本番反映を成功と見なしません。

## 読者向けAPIと測定

- `src/worker.js`にはコメント、投票、反応などのAPIがあります。Cloudflare Workers + SQLite Durable Objectsを使用。
- 静的な記事と、API依存の操作を分離。APIが利用できない時も閲覧は継続します。
- PVはJavaScriptが動作するページの実表示回数。同じページの再読み込み・別ページからの再訪は加算し、同一イベントの通信再送は`viewId`で重複排除します。非表示・事前読み込み中は最初に表示されるまで送信せず、タブを戻しただけでは加算しません。BFCacheからページ自体を再表示した場合は新しい表示として数えます。
- `/api/engagement`の`pageViews`がサイト全体、`articles[slug].pageViews`が記事別の累計PV。既存の`visitors`は匿名ブラウザ識別子の数、`articleReads`は1日あたりのブラウザ×記事の重複除外件数であり、PV・人間の人数・読了数へ読み替えません。APIの既存`unit: anonymous-browser`は旧項目の単位として維持し、PVの単位は`pageViewTracking.unit: page-view`で区別します。
- 集計日は日本時間。`today`・`yesterday`・`day`の`pageViewsCoverage`は未計測`unmeasured`、開始日の一部`partial`、終了済み日`complete`、当日途中`in-progress`を区別します。開始前のPVは`null`で返し、最初の有効なPVの日時を`pageViewTracking.startedAtUtc`に記録。古い閲覧数からPVを推定・移行しません。
- `last7Days`は当日を含む直近7暦日のPV合計。`measuredDays`と`complete`で期間の欠測を示し、`complete`も当日が終了したという意味ではありません。日別カウンターと表示イベントの重複排除記録は直近14日分に制限し、累計PVは保持します。既存のDurable Objectを使い、追加の計測サービスや有料APIは導入しません。
- 急増の原因を日次スナップショットまで待たずに確認できるよう、PVは日本時間の1時間単位でも保持します。`hourly.today` / `hourly.yesterday` / 日付指定時の`hourly.day`は、各時間を`unmeasured` / `partial` / `complete` / `in-progress` / `future`で区別します。`topArticles.currentHour` / `today` / `last7Days`（日付指定時は`day`）は全記事のPVカウンターからサーバー側で順位を作り、直近20記事だけを見て当たり記事を取り逃がさないようにします。急増した時間が過ぎた後も原因を遡れるよう、`?hour=YYYY-MM-DDTHH`で直近14日以内の1時間を指定すると、`selectedHour`にその時間のPVと流入元、`topArticles.selectedHour`にその時間の上位記事を返します。`scripts/growth_diagnosis.py`はこのGETだけの情報と既存X送達台帳を突き合わせ、X配信・単一記事・混合流入のどれが有力かを因果断定せず整理します。さらに同時間帯の `pageViewKinds` を使い、記事閲覧が中心か、トップ・一覧・連載などのナビゲーション表示が中心かを別軸で記録します。ページ種別は表示先の内訳であり、同じ人の回遊回数や実人数の推定には使いません。
- セッションは一般的なWeb解析に合わせ、30分間ページ表示がなければ新しい訪問として扱います。ブラウザにはランダムUUID・最終表示時刻・粗い流入区分だけを保存し、サーバーにはハッシュ化したセッションIDを重複排除用に直近14日だけ保持します。`sessions`は訪問回数、`visitors`は匿名ブラウザ識別子、PVは表示回数であり、相互に読み替えません。導入前のセッション数は復元せず`sessionTracking.startedAtUtc`で開始点を明示します。
- 流入元別PVは、セッション最初の「X / 検索 / その他外部 / 判別不能」をその30分セッション内の後続ページにも引き継ぐ**セッション獲得元**として集計します。書き込み量を抑えるため時間別カウンターだけを保存し、当日・日付指定の流入元PVはその日の時間別値を読み取り時に合算します。累積の流入元PVや記事別の流入元PVは保持しません。`pageViewSources*`の開始前は復元せず、完全な参照URL・検索語・UTM文字列は保存しません。従来の`channels` / `arrivals`はブラウザ単位の累積参考値として互換維持し、PV流入元とは別指標です。
- サイト全体PVの増加が記事由来か非記事ページ由来かを判別するため、各表示を `home` / `article` / `archive` / `serial` / `other` の5分類だけで集計します。ページ種別も時間別カウンターだけを保存し、当日・日付指定の内訳は時間別値から合算します。累積のページ種別カウンターは保持しません。`pageViewKinds*`は完全なpathnameを保存せず、独立した開始時刻を持つため導入前のPVを0で埋めません。
- 記事ごとの`last7DaysPageViews`も同じ日本時間7暦日の表示回数。トップと記事末尾の「よく読まれている記事」は全公開記事を候補に、この値→当日PV→実際の掲載日時の順で選びます。現在読んでいる記事は記事末尾の候補から除外します。旧ブラウザ数、いいね、編集者による固定選択をPV順位に混ぜません。必要な値が欠けた場合はランキングを表示せず、新着記事への通常リンクを使います。
- 運営者の確認は`?analytics=off`でそのブラウザの自動閲覧送信を停止できます。`/privacy/`の「このブラウザの閲覧を集計しない」でも切り替えられ、`?analytics=on`で再開できます。設定は`localStorage`の`mihassei-analytics-disabled-v1`に保存（保存できなければ当該ページのみ）。`navigator.webdriver === true`の自動操作も送信を抑止しますが、全botや運営者を自動判別する仕組みではありません。GET集計表示と明示的ないいね等の操作は独立しています。
- [`scripts/record_metrics.py`](../scripts/record_metrics.py)はGETだけで前日の集計を`analytics/daily/`へ保存。schema v3は日別PV・対象日の計測範囲・計測開始日時・記事別累計PVを旧ブラウザ指標と分けます。新APIが利用できる場合は、その日のセッション数、24時間のPV列、上位記事、流入元別PVも同じ日次ファイルへ固定して、オンライン側の14日保持を過ぎても比較できるようにします。累計値は取得時点の値であり、対象日の終了時点の値ではありません。旧APIに新項目がなければ欠測のまま残し、既存のschema v2/v3記録は上書きしません。終了済みの日付でも計測開始日は一日分の実績とは限りません。
- 日次記録の`recent_articles[].page_views_report_day`は、その記事の`date_jst`1日分のPVです。同じ完了日で記事同士を比べる編集分析ではこれを優先し、公開時刻が遅い記事はその日に公開されていた時間も併記して補助的に正規化します。`page_views_last_7_days`は取得時点の推薦用PVとして残し、`page_views_last_7_days_window`で対象期間を確認します。前日の終了値、7日窓、累計PVを混同せず、日次の伸びは`daily_page_views`と計測範囲を主に確認します。旧ブラウザ指標は互換性と補助分析のために保持します。
- コメント等の書き込みは制限・検証・削除経路が必要です。管理用トークンはCloudflareのSecretとして扱い、GitHubや公開JSに記録しないでください。
- 登録・保存・削除・プライバシーの細部は実装とサイト内`/privacy/`を参照。新しい計測項目を単純な「実人数」と表記しないでください。

## チェックと公開

```bash
python3 scripts/build.py
python3 -m unittest discover -s tests -v
```

- CIの正本は[`.github/workflows/check.yml`](../.github/workflows/check.yml)。全体テスト前にビルドと同じ記事loaderで必須項目・タグ等を検証し、形式不正のまま各テストからビルドを繰り返さないようにします。Pythonテスト、Nodeテスト、Workerのdry-runを含みます。 Pythonは`tests/site_build_fixture.py`で完全な差分を判定し、市場観測データのみ・近況JSONのみの変更はそれぞれの公開表示・画像元・スキーマ・SEO検証に限定します。既存の編集メモ（DAILY_EDITORIAL_BRIEF・EDITORIAL_IDEAS）と連載編集方針（SERIAL_EDITING_GUIDE）だけを更新するPRとmainへのpushでは、サイト・公開・担当重複・CI選択を検証し、画像エンジンと実Chromeの再試験を省きます。通常ニュースのPRで記事JSONだけを変更した場合、または記事・採否・manifestとJPEGの新規1枚だけを変更した場合は、合成データだけの画像エンジン検査を省き、全Python検査・実Chrome・画像の履歴保護を通します。既存記事の専用SVGに対応する共有PNGを1枚だけ追加するPRでは、本文・SVGとPNGの対応を先に検証し、共有表示・画像・SEOのPython検査と実Chromeを通します。mainへの統合後は全検査を行います。新規の全サイトビルドは保持し、規定外の差分や判定不能時は全テストへ戻します。失敗後に軽い検証へ切り替える再試行はしません。
- Cloudflare Buildsは本番`main`の自動デプロイを有効にし、非本番のプレビューブランチビルドはOFFにします。ブランチごとの`wrangler preview`がDurable Objectの無料namespace枠を使い切るためです。既存namespaceは削除せず、PRは上記CIで検証し、統合後の本番revisionと実配信を確認します。プレビュー停止を画像・記事発行や本番ビルドの停止と混同しません。再有効化する場合は無料枠と実行コマンドを確認し、本番のbindings・migrationsを変更したり、検証失敗時に本番deployへ切り替えたりしません。
- 本番の公開確認は[`.github/workflows/verify-public-photos.yml`](../.github/workflows/verify-public-photos.yml)を参照。公開revisionの完全SHA一致を最大12分待つ処理はここへ集約し、同一リポジトリのmainの公開確認が成功してからPV/API診断を実行します（定時・手動診断は維持）。PR・CIの成功と、公開URLの到達・画像表示の成功を混同しません。
- 記事の編集方針と引き継ぎは[`EDITORIAL_LOOP.md`](EDITORIAL_LOOP.md)、検索インデックスは[`SEARCH_INDEX_REFRESH.md`](SEARCH_INDEX_REFRESH.md)を参照。
- 不要な従量課金サービス、外部AI API、広告費を勝手に導入しません。限定公開の編集レビューボードはOpenAI Sitesの別サイト。費用確認は、新聞本体のCloudflare契約・ドメインと、所有する全Sitesが共有する月間枠を分けて行う。[Sitesの利用量と料金](https://learn.chatgpt.com/docs/sites/usage-and-cost)

## Docsの原則

READMEに日々の実装記録、過去の施策や実験日記、デプロイ操作の全手順を追記しないでください。小さな改善はPRに残し、長期間有用な手順だけを該当ドキュメントへ反映してください。



### GPTによる本番確認と画像停止状態

CloudflareのBot Preference Syncは、Searchを許可・Trainingを不許可・ユーザー代理のAgentsを許可とする。広告ページでAgentsを一律ブロックすると、配信robots.txtにChatGPT-Userの全面Disallowが追加され、GPTの公開確認が止まる。学習クローラーの禁止とユーザー代理の閲覧を混ぜず、設定後は配信robotsと実際のGPT読取りを別々に確認する。

`GET /api/image-control` は、固定したGitHub画像workflowの実状態だけを返す読取り口。nonce・短い有効時刻・no-store・失敗時503を使い、停止状態を古い成功応答で代用しない。GitHub接続がworkflow状態APIを扱えない実行環境から利用する。無認証の公開GitHub上限に達した場合も画像処理を止め、有料経路や状態推測へ切り替えない。
