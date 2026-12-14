# Midnight Viaduct — 未達成項目の目標

このチェックリストは「公開ゲームと常設オンラインサーバーを完成させる」という継続目標を維持し、実装済みの変更と未検証事項を分ける。

## 実装済み

- シングルプレイの物理・AI・一般車・接触を`src/client/solo.worker.ts`の固定60Hz Workerへ分離。操作イベントから状態変化した入力を即送信し、ゲームパッドだけ定期サンプル。手動シフトの押下イベントはカウントダウン中もキューに保持。ブラウザ統合試験でシングル走行、オンライン2人、カウントダウン中のモバイル変速、横向きレイアウトを確認。最低画質のタッチ試験は電話/タブレットで191/198km/hを確認し、試験環境はSwiftShader 1〜2fps。ソフトウェア描画時もゲーム状態はWorkerで進み、実GPUのFPSや実機発熱は未検証。
- 2026-12-14の操舵調整: 公開レイキャスト車両機能は接地・サスペンションの低レベル制御で、既存の道路座標系やサーバー権威のレース物理へそのまま移せるアーケード完成品ではないため採用しない。速度二乗で急減していた舵角を速度に対して緩やかに減らす形へ変更し、タイヤ横力の基準値を16%増加、ドリフト中のグリップ低下を31%から17%へ軽減。共有物理コードなので予測とWorker権威物理が同じ設定になる。高速舵角・自動ドリフト角・勢い維持の回帰テストを追加し、`npm test` 28/28、`npm run build:site` 成功。
- 2026-12-14のアーケード挙動チューニング第2段: 横力基準20.5、スライド中グリップ低下12%へ変更。自動ドリフトの立ち上がりを滑らかにし、車体ヨーの追従を遅くしてスライドの慣性とカウンターステアの手応えを追加。理想円弧シミュレーションで40m/s時に半径70mは走破、半径40mは壁へ到達し、減速が必要な境界を保つ。カウンターステアでヨーが反転し、横位置を道路内に保ちながら速度を維持する試験を追加。`npm test` 29/29通過。実車端末での手触りは未確認。
- 2026-12-14の快適性優先調整: ユーザー要望に合わせ、リアルな速度限界よりも「少しオーバースピードでも操作で曲がれる」余裕を優先。横力基準24.5、濡れ路面グリップ0.9、速度依存ダウンフォースを強化し、スライド中グリップ低下12%、ドリフトヨー利得0.72へ。40m/s・半径40mを乾燥/濡れとも走破する回帰試験を追加。ドリフト姿勢・カウンターステア・全29テスト通過。実機の操作感は引き続き未確認。
- 2026-12-14の競争相手AI調整: 旧旋回目標11.3m/s²は新しいタイヤ限界に対して保守的で敵の弱さにつながるため18m/s²へ引き上げ、濡れ路面のAI速度ペナルティも.84から.9へ緩和。目標288km/hで全20レイアウトを乾燥・濡れ両方走行し、接触なしで完走する回帰テストを追加。
- モバイルで明示した`?quality=minimum`が初期化時にPERFORMANCEへ上書きされる問題を修正。指定がない場合のモバイル既定値は引き続きPERFORMANCE。
- 2026-12-14最低画質向け車両LODを追加。`scripts/vehicle-minimum.mjs`で高密度4車種のメッシュを約55%比率へ簡略化し、最大512px・WebP品質84で派生GLBを再生成できる。G500は14.51MB→1.81MB/229,337→126,124三角形、4Runner 1.89→0.78MB、Mustang 2.50→0.83MB、458 1.60→1.10MB。`src/client/finish.ts`と`src/client/car.ts`で最低画質時にLODを読み、画質変更時に通常モデルと再切替する。`npm run test:vehicle-minimum`で4車種のHTTP/GLTF読込、G500の画質往復、ブラウザエラーなしを確認。品質差・FPS差の実端末確認は未達。
- 2026-12-14 Mac M5 ProのMetal GPUで最低画質横向き試験を実行。Google Chromeの844×390 phone landscape / 1180×820 tablet landscape模擬画面で、G500を152km/h、各60FPS、p95 16.8/16.7ms。さらに濡れ路面G500の`npm run benchmark:graphics`でMINIMUM/PERFORMANCE/HIGH/ULTRAすべて60FPS、p95 16.7–16.8msを測定。これはMacの実GPUによる測定だが、iPhone/iPadのSafari実機・発熱・長時間負荷を保証しない。`scripts/mobile-drive-check.mjs`はレースの3秒カウントダウンを除いて加速試験するよう修正。
- 日光による白飛びを抑制。夜間は路面を照らす低強度・影なしの前照灯スポットライトを有効化し、昼間とメニューでは消灯する。
- 横向きモバイル向けの大型タッチ操作、自動ドリフト、ブースト操作の削除。
- オンライン選択も車選択から開始し、選択・変速・コース・時間帯の後にルーム作成／参加を表示。
- `MINIMUM`画質を追加。解像度・ミラー解像度・車材質の法線／粗さ／金属マップを落とし、車体色と高精細モデルは保持。
- オンライン入力遅延を修正。旧Workerは340msで操作を間引き、Worker v18で最新入力のみ、50ms入力、100ms同期、220ms無操作タイムアウトに変更。v21では状態pulseの受理を45msに短縮。ブラー／タブ非表示／タッチ解除で操作を消し、古い入力キューを残さない。
- オンライン接触の遅れをさらに抑制。相手車の表示補間を約400msから約100msに短縮し、権威更新前に相手車との接触をクライアント側でも予測する。Workerの状態更新間隔を50msに短縮。対人接触時に無操舵の並走車へ旋回を作らない回帰テストを追加。
- 近距離／遠距離の回線品質に応じる姿勢P2P経路を追加。WebRTC DataChannelを最大4ピアへ張り、順不同・再送なしの36バイト固定長姿勢を約30Hzで送信。SDP/ICEは既存WorkerのD1キューでシグナリングし、D1行は最大100ms間隔で回収する。受信側は到着ジッタに応じて2〜12 tickのバッファで補間し、P2Pパケット欠落時の外挿を75msに制限。DataChannel ping/pongとWorker pulse RTTは直近10サンプルの低位20パーセンタイルで比較し、タブ非表示・フォーカス外・測定鮮度切れ・P2Pが1.2倍より遅い時はWebSocket描画へ戻す。直接姿勢は描画とクライアント予測接触だけに使い、衝突・順位・完走はWorkerの権威状態で確定。
- ネットワークpulse、P2P姿勢送信、RTT probeを描画ループから独立した16ms timerへ移動。物理予測の独立timer案はヘッドレス低FPS負荷時に同期が不安定だったため採用せず、描画側の固定tick accumulatorへ戻した。通信timerの独立性は別途維持する。JSイベントループを止める長い同期GPU処理がある環境は別途実機で検証する。
- オンラインの予測物理と固定60Hzシミュレーションを `physics.worker.ts` に移し、最新入力を50ms周期でMessageChannelからWebSocket Dedicated Workerへ直接渡す。入力採取はページ側8ms timer、ゲームパッド/タッチ/キーボード状態の変化をPhysics Workerへ送る。Network Workerはheartbeatを管理し、room/snapshotを1件に集約して古い状態の滞留を防ぐ。接触は権威サーバーで確定し、Physics Workerはmob交通接触を予測する。`tracks.ts` のTrackRegistryは選択コースだけ遅延構築し、Physics Worker内で全20コースを常時実体化しない。描画・RTCDataChannel送信はページ側に残る。
- 接触時の位置・姿勢スナップも制限。プレイヤー同士は車1台あたり横16cm/物理tick、Mob車接触は横20cm/tickずつ段階分離し、プレイヤー衝突のヨー変化は1回0.045rad、Mob接触は0.05rad以下。公開Worker v21の専用2人衝突E2Eを2回実施し、操舵0の車にも反対側パネルの損傷を同期、車体の横位置スナップを最大0.31m/約50ms以下に抑えた。
- iOS／Androidのページ拡大・文字選択を抑制。viewport倍率固定、`touch-action: manipulation`、長押し選択・ダブルタップ・Safari gestureのキャンセルを設定。フォーム入力文字の選択も無効化し、入力自体は維持。
- コース選択時の時間帯・天候選択、曇天／濡れ路面の環境、追走ミラー、ライバル距離表示、一般車と押し出し処理。
- 名前設定、5人部屋、待機・途中参加案内、オンライン同期、チャット、エモート。
- 車→AT/MT→コース→時間帯の選択順と遅延レンダラー読み込み。車は静止画像ではなく、実際の異なるGLBモデルを真横から表示する。GLB読込後の空表示を修正し、ローカルPlaywright画面で選択車モデルの描画を確認。
- レース開始操作は初期化中にロックし、「開始中…」と表示する。
- メニューと走行のBGM、複数レイヤーのエンジン／ターボ音に加え、CC0の実車排気音をスロットル入力時のトランジェント音として追加。ブラウザの自動再生制限により音声はユーザー操作後に再生。
- 2026-12-14モバイル音声起動修正: PC Chromeでは鳴る一方モバイルで無音との報告を受け、AudioContextの生成・resumeを最初のpointer/key gesture内で同期的に呼ぶ。再生を目的とする`navigator.audioSession.type='playback'`を対応ブラウザで設定し、未対応時は標準出力経路へfallback。初期UI/状態はON、初回サウンドボタン押下でOFF、再押下でON。以前の「ボタン上でunlock→そのままtoggleして即OFF」の競合を除去。AudioContextのresume直後に合成BGMを出し、リモート音源の取得・decodeを待って無音になる時間をなくす。`npm run test:audio`でON/OFF遷移、destination手前のRMS約0.024→muted約0.00055、playbackセッション設定を確認。PC ChromeのWeb Audioグラフ試験であり、実機スピーカー経路の聴感は未確認。
- 20コース、曲率に応じた速度制約と車両運動、AI交通。ユニット試験21件が通過。
- 常設Worker: https://midnight-viaduct-online.satinydock256.chatgpt.site/health （2026-12-14 health応答 `ok:true`、WebSocket、D1）。公開Web: https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/ 。

## 公開・自動検証

- 2026-12-14 オンライン専用「透明壁／押し戻し」原因を再調査。前回の「入力番号をサーバーtickへ整列させれば一致する」という診断は不十分だった。公開Pagesの2ブラウザでアクセルを8秒保持する回帰試験を追加し、旧版でローカル予測が最大2.47m後退することを再現。クライアント物理tickの連番と権威サーバーの壁時計tickを同じ時間軸と仮定した不整合を直すため、サーバー受信時刻（D1 `updated_at`）で履歴を並べ、各固定tick時刻までに到着した最新入力を権威物理へ適用する方式に変更。入力連番はack/reconciliation用、受信から400msを超えた入力だけneutral化。catch-up上限600tick、入力保存write barrierを維持し、連番の初期値をレース経過tickへ人工整列する処理を削除。Worker v33（Sites version 33）、Pages commit `2b13cac`（Deploy run #78成功）へ公開。`npm test`42/42、`npm run check`、`npm run build:site`成功。公開2ブラウザ8秒アクセル試験3回で前進246.5–252.2m、最大後退補正0m、最高156–158km/h。Worker遅延pulse試験（約524–525ms）では入力履歴のcatch-up各100/112tick、前進48.4/51.5m、最後の入力ackを確認。最新Workerのオンライン解除試験ではneutral後steer約0、throttle約0.0009。接触試験では接触損傷同期、無操舵車の方向変化0.007rad/tick、横移動0.067m/tickを確認。TURN資格情報未設定による任意の`/rtc/ice-servers` 503は従来どおりWebSocket/STUNへfallbackし、今回の走行試験に致命的エラーなし。これらは同一Mac上のヘッドレスブラウザと公開Workerの機械試験で、実iOS/Android端末・別回線での長時間安定性やユーザーの「透明壁」再発有無は未確認。

- 2026-12-14 ガードレール／操舵の再調整: レール接触時の速度低下を1.1秒ごとに一度だけ3.8m/s（約13.7km/h）へ制限し、連続擦過で毎tick減速しないよう変更。衝突後も進行角・ヨーを維持し、道路内へ0.045〜0.10radだけ軽く戻す。操舵最大角を連続入力として扱い、低速ほど大きく高速ほど滑らかに小さくする曲線へ変更。道路の4〜20m先から曲率半径を見積もり、カーブ方向へ切っている時のみ最大12%補助し、入力ゼロでは自動操舵しない。タッチの左右ボタンを中央ニュートラルの横スライダーへ置換。`npm test` 37/37、`npm run check`、`npm run build`成功。ローカル `npm run test:mobile`: phone 195km/h/56fps、tablet 193km/h/36fps。公開版 `TEST_URL=<Pages URL> npm run test:mobile`: phone 195km/h/57fps、tablet 198km/h/34fps。いずれも操舵スライダー入力と横向きUIを通過（SwiftShader模擬環境）。`npm run test:worker-input`でオンライン入力解除を再確認。GitHub Pages Deploy run #68成功、Sites Worker version 27を公開し、health `ok:true`と公開2人入力解除試験を確認。`npm run test:browser`のローカル走行／オンライン／モバイルレイアウト回帰も通過。実機の手触りは未確認。

- GitHub公開コミット `fdc2926`。Pages Action 49187734842 成功。常設Sites Worker version 18もデプロイ成功。公開URLでGLB側面表示、夜間路面照射、開始中のdisabled／文言を確認。
- 追加の排気音レイヤーはSoundzaの “Supercar Engine Rev” CC0素材からプレビュー音源を使用（`public/audio/supercar_exhaust_rev.mp3`）。出典・権利情報をクレジットへ掲載。スロットル立ち上がりでRPM連動のピッチ／フィルタをかけた短い排気トランジェントとして再生。`npm run test:browser` は音声ファイルのHTTP 200読込も含め成功。
- `npm run build:site` 成功（大きなVendorチャンク警告あり）。今回の姿勢codec／ジッタバッファ追加後は `npm test` 25/25、`npm run check` と `npm run build:site` が成功。
- 公開Worker v18の2人レースは完走し、勝者・結果状態・一致する順位を確認、投票後に再戦開始・損傷リセット、ソケットエラーなし（c1-2、ルーム `2E2419`）。同一ライン開始で双方の早期接触損傷を観測したが、NPC／壁を除外した対人接触証明ではない。
- 公開Worker入力受け入れ試験で、0.8操舵・0.85アクセルを押した後、neutralを送ると権威状態が操舵 `0.0000`、スロットル `0.0001`まで戻った（`npm run test:worker-input`）。
- 公開ブラウザ回帰は車選択、走行、2人オンラインUI、SSR、手動変速、横向き含む5画面比率、最低画質選択、オンライン車選択先行、排気音再生ノード生成を通過。`npm run test:catalog`: 28台／25 GLB、20コース、時間帯と4画質を通過。公開commit `3014c29`のPages Action run 18成功。公開横向きモバイルブラウザ844×390でズーム／文字選択抑制、オンライン車選択先行、HTTP/JSエラーなしを確認。
- 2026-12-14 Worker v23を公開デプロイ済み（Sites version 23）。`/health` は `ok:true`、transport `websocket`、state `d1`。D1シグナリング行の回収間隔を最大100msにして読み出し頻度を抑えた。
- 2026-12-14、commit `4110c32` のPages build/deploy成功、公開E2EでWebRTC DataChannel openとbinary姿勢受信。標準2人試験のPhysics Worker入力は14.9/16.4Hz。844×390・MINIMUM・80ms人工描画遅延の公開2人試験では描画2〜4回、Worker入力17.5/16.7Hz、P2P pose送信4/12回・受信12/3回。P2P pingとWorker RTTの低位値は約0.5〜1.4秒に揺れ、少なくとも一方はWebSocket姿勢表示へフォールバック。heartbeatカウンタの増加は確認したが、この診断では正確なheartbeat周期を評価しない。ソフトウェアSwiftShaderと同一Mac上の2クライアントによる負荷試験で、物理/入力は描画周期から改善した一方、ページが詰まる間のRTC送信は残課題。これらのRTT値は実回線のレイテンシとして扱わない。
- 公開Worker v23の入力解除E2Eで操舵約0、スロットル0.0000278。2人の対人接触E2Eも通過し、無操舵のゲストへ損傷を同期、最大横位置差分0.383m。シグナリング負荷変更後も権威接触と入力解除を確認。
- 2026-12-14の公開Worker最新完走受け入れ: `npm run test:worker`で常設WebSocketに2人接続。C1-2で接触と損傷同期、1人だけの完走確定、両者が一致する最終状態/順位、投票後再戦と損傷リセットを確認。Winner `Acceptance guest`、finish tick 17441、room `D926D4`、socket error 0。
- 2026-12-14、`scripts/traffic-check.mjs`がオンライン前設定UIを飛ばしていたため`#setup-launch`を追加。`npm run test:traffic`後、2クライアント双方が同一tickの一般車衝突・反応・損傷を受信した。
- DEM監査: いろは上りの全体p90差84.7mは主に長い山中トンネル内の路面と地表DEMの差。トンネルと600m範囲を除くとp90 1.08m/p95 2.44m/max10.49m。箱根全体p90 24mで、大きい差の多くはOSM橋区間とその前後に集中する。地表DEMだけでは橋の道床高を検証できないため、トンネル/橋の差を即座にコース誤りとは扱わない。
- 2026-12-14再監査 (`npm run test:elevation`): 国土地理院DEMをHakone 459点、いろは下り308点、上り406点で取得。いろは上りの最大差約211mはOSMで確認できる長さ932mのトンネル (s=9899–10831m) 内。トンネル区間と前後600mを除くとp90 1.05m/p95 2.74m/max9.50m。箱根の最大差52.11mはOSM橋 (s=9423–9576m) 上。箱根全体p90 24.3mは他の複数橋・斜面際の区間を含み、単一のDEM高低差としては未解決。生サンプルは`data/elevation-audit.json`。
- 2026-12-14 操作感第3段: `src/shared/physics.ts`を横加速度33、濡れグリップ.94、ダウンフォース係数1.25、ステア比14、操舵応答.22へ調整。乾燥/湿潤とも230km/h・半径45mの旋回余裕を回帰試験に追加。狭いヘアピンは減速が必要なまま。`npm test`35/35、`npm run build`と道路監査成功。実機操作感は未確認。
- 2026-12-14 最低画質の非同期GLB適用を修正: 従来の詳細マップ解除がモデル読込前に一度走り、後から読み込むGLBへ適用されなかった。`src/client/vehicle-detail.ts`へ可逆なdetail切替を分離し、モデル読込完了時にも現在画質を適用。単体回帰追加後`npm test`35/35、`npm run build`成功、`npm run test:browser`成功。
- 2026-12-14、運転の優先基準を再確認: リアルな限界値より爽快感を優先し、「少し速すぎて難しい」と感じるコーナーでも操舵で曲がれる余裕を持たせる。`src/shared/physics.ts`の現行アーケード設定（横力33、ウェットグリップ.94、ダウンフォース1.25、ステア比14）と、入力なしで道路へ自動追従しない挙動を維持する。回帰試験は乾湿両方で144km/h・半径32m、173km/h・半径40m、230km/h・半径45mの旋回、カウンターステア、オートドリフトを検証。`npm test`35/35。数値試験は通過したが、実プレイでの最終的な手触り確認は未達。
- 2026-12-14 操舵精密化第2段: 追加の指摘に合わせ、車速に対して最大舵角を`.44*(.18+.82*exp(-speed/60))`へ引き下げ。スライダー/スティックの速度も測り、速い操作ほど感度を最大30%下げる。`getCoalescedEvents()`で間引かれたpointer samplesも読み、rate envelopeは180msで減衰。基礎のprogressive curveもさらに低感度化。カーブ補助の上限を12%から20%へ上げ、外側へ向かって曲がり中かつガードレール1.25m以内の時だけ、最大0.006m/physics tickの内向き反発を追加（毎tickの反発を累積しても徐々に戻す小さい力）。公開source commit `dc24853`から後続commit準備中。`npm run build:site`、GitHub Actions Pages build/deploy run #80成功。操作速度に対する自動減衰・車速別のハンドル感・壁際補助は、実プレイの最終調整が必要。
- 2026-12-14、ショールーム車両プレビューにも軽量LODを適用。PERFORMANCE/MINIMUMは4車種のコンパクトGLB、HIGH/ULTRAは通常GLBを選択し、ロード中オーバーレイを表示。`npm run test:vehicle-minimum`で4車種、画質の往復切替、プレビューの読込・エラーなしを確認。iPhone 17e / iPad Pro 11-inch (M5) のiOS 27.2 Simulator Safariでプレビュー表示を確認したが、物理端末ではない。
- 2026-12-14更新後のMac M5 Pro / Chrome Metal計測: phone landscape 844×390とtablet landscape 1180×820でG500走行は153km/h、60FPS、p95 16.8ms。`npm run benchmark:graphics`も濡れ路面でMINIMUM/PERFORMANCE/HIGH/ULTRA各60FPS、p95 16.7–16.8ms。ブラウザ回帰は5コース選択・シングル/オンライン2人・モバイルMT・5つの電話/タブレット寸法で成功。実端末性能・熱特性は未測定。
- 2026-12-14 WebSocket disconnect cleanup: close/error時のD1掃除をWorker `ExecutionContext.waitUntil()`に登録し、create/joinの処理中に切断する競合も処理。公開Worker v25で実装、v26へ物理係数を更新済み。強制切断後のルーム消去・同コードjoin拒否を本番確認し、対人接触と入力releaseも本番で再受入済み。
- 2026-12-14 公開画面の開始確認を再送可能に変更。画面／renderer準備が終わる前はdisplay-readyを送らず、サーバーの受理がroom状態に反映されるまで400ms間隔で再送する。Playwright公開試験で両者の最初のdisplay-readyを意図的に破棄し、描画更新を120ms間隔へ制限しても、再送後に両者のdisplayReadyを確認して同一予定時刻でraceへ遷移。テストの開始待ちはプロトコルの最大準備時間を許す65秒へ延長。Pages commit `3ced19f`で公開、GitHub Actions run #97 success。直近の2回の遅延表示試験で安定したが、実機旧端末の開始時間は未確認。
- 2026-12-14 WebSocket-only表示のsnapshot間隔に約0.9〜1.05秒のp90揺らぎを観測。サーバー状態のない区間で道路座標に沿い位置を予測する外挿を0.75秒から最大1.5秒へ延長し、コース終端と道路幅でクランプ。`extrapolateRoadState`の向き・速度・道路端・ゴール制限テストを追加。`npm run build`成功、netcode試験5/5通過。Pages commit `79125fc`で公開、Actions run #99 success。P2Pが使えない時の見た目改善であり、D1更新頻度や衝突のサーバー権威遅延は短縮しない。
- 2026-12-14 公開2ブラウザ低FPS同期試験（SwiftShader、描画約8fps、120ms RAF throttle）。display-ready欠落から回復した上で、姿勢P2P約25〜26.6Hz、入力約16.7〜17Hz、同一ホスト内DataChannel RTT 0.2msを観測。別Network isolateの権威Worker経路ではpulse RTT低位値約131〜383ms、host server-work中央値約360ms（入力flush73ms、frame読込130ms、room書込137ms）、guest pulse応答中央値約124ms。TURN資格情報未設定で`/rtc/ice-servers`は503になり、今回のテストは同一ホスト候補`host/host`だけ。よって外部ネットワークRTT、異なるNAT、TURN経由の品質は未検証。
- 同低FPS WebSocket-only試験では3秒で相手スナップショット9〜11件、走行進捗約36〜52mを確認。スナップショットのみの更新間隔p90は約0.9〜1.05秒で、外挿上限延長はこの揺らぎに対する表示予測として検証。これは同じMac上のヘッドレスブラウザであり、別回線・実スマホの操作感は未測定。
- 2026-12-14全ユニット試験は44件中43成功、残る1件は`competitive AI ...`の`iroha dry`で接触2回。今回の通信・外挿変更とは無関係の既知AI回帰として残す。接続・開始・姿勢同期目標は継続中であり、完了扱いにしない。
- 2026-12-15 公開環境の低FPS再試験（描画約8fps）でWebRTC姿勢送受信は25.5–27Hz、入力16.6–17.8Hz、同一ホストDataChannel ping/pong低位値0.2ms。WebSocket remote snapshotsはp90約923–1187ms、Worker pulse往復低位値約130–379ms。WebRTC選択候補はhost/hostで、遠隔回線値の証拠ではない。Worker host側のD1 stages中央値はinput flush80ms、frame read136ms、room write137ms、server work367ms。P2P表示経路は滑らかに更新されているが、権威状態・接触の遅れは残る。
- 2026-12-15 P2P pose欠落時の外挿を75msから最大180msへ延長し、速度を道路相対方向から前進／横移動へ分解、コース終端と道路幅でクランプ。`PeerPoseBuffer`のジッタ・欠落・制限テストを追加し、netcode/input timeline 10件成功、`npm run build`成功。実パケットロス環境では未検証。
- 2026-12-15 Worker version43でD1 input-frame取得に(code, updated_at) indexを追加し、前回simulation tickの2秒前以降へ読み取りを限定。version44でホストが同じisolate内で観測した入力をD1の書込み完了待ちなしで他参加者のD1 frameへマージ。入力履歴test 5/5、netcode+timeline test 11/11成功。遅延入力E2EではinputFlush 29ms→0ms、serverWork 300ms→283ms。低FPS RTC本番試験のhost medianはversion43で340ms、version44で264ms、inputFlush 70ms→0ms、P2P 25.6–27Hz、入力15.9–16.7Hz。単発の同一Mac試験で、経路もhost/host候補のため改善率は参考値。version44をSitesへ公開、health/contact/delayed-input受入は成功。WebSocket-only低FPSではremote snapshot p90約1.25–1.49秒、入力率の一方の参加者が約12.9Hzでcadence gateに未達。外部回線/実端末/TURNは未検証。
- 2026-12-15、fresh P2P poseを使う対人接触のクライアント予測を追加。DataChannel直受信・メインスレッド受信の両方をPhysics Workerへ渡し、現在姿勢とRTT/2から最大180msだけ前方予測してサーバーと同じ衝突解決を自機予測へ適用。260msより古い姿勢は無視し、D1 Workerの権威状態は維持。接触手前予測・stale pose phantom回避の単体テストを含むnetcode/input/prediction 13件と`npm run build:site`成功。Pages未デプロイ、ブラウザ接触E2E未実施。現物プレイで誤接触・スナップがないか公開後に検証する。
- 2026-12-14 ステアリング入力の左右ボタン選択を維持し、ボタン舵角の目標を0.76から0.58へ下げ、押下・解除を毎フレーム上限付きで滑らかに変化させる。ボタン舵角の変化速度も`steeringInput`へ渡すため、素早い操作だけ最大12%以内の感度増加が働く。道路曲率に応じる既存のアーケード補正を共通の車両物理に通す。型チェック成功、ゲーム試験は32件中31件成功。残りは既知のiroha dry AI接触2回で今回の入力変更とは独立。
- 2026-12-14、ユーザー依頼で`.site-maintenance`を削除し、commit `1c6a9e9`でPagesをプレイ可能な状態へ公開。Deploy run #64成功、ライブURLはゲーム本体のHTMLを返すことを確認。公開URLのブラウザ回帰はシングル走行と2人ルームの入室・チャット・レース開始・走行まで通過したが、最後のコンソールエラー検査はTURN credentials未設定による`/rtc/ice-servers` 503を検出し終了。TURNがない場合はSTUN/WebSocket経路へfallbackする。常設Worker `/health` は`ok:true`、D1、WebSocket。TURN中継なしの別回線接続は未検証。公開状態は再び制作中へ戻さず、次のユーザー指示まで維持する。
- 2026-12-14 `npm run test:mobile`: phone/tablet landscapeで操作UI・ミラー・タッチ走行成功、193/192km/h。SwiftShaderの描画は約2fps/p95 917–1000msで実GPU性能の証拠ではなく、実機QA未達。

## WebRTCと回線品質の実機確認

- DataChannel/WorkerのRTT比較にping/pong低位20パーセンタイル窓と可視タブ条件を追加。直近10サンプルで単発スケジューラ停止の外れ値を抑え、タブ非表示・フォーカス外では測定値と姿勢bufferをリセットしてWebSocketへ戻す。持続する遅延上昇は窓の更新で追従する。測定が欠ける場合も安全側のWebSocket経路を使う。
- Worker v23、Pages、同一Mac上の2ブラウザで、直接host候補による姿勢DataChannelとping/pongを確認。低位値は3.1ms／2.9ms、実測の範囲は同一端末のみ。遠距離／異なるWi-Fi・携帯回線で経路優位性を比較する実機測定は未実施。TURN資格情報も未設定。

## 2026-12-14 カウントダウン同期

- オンライン開始を`preparing → syncing → arming → countdown → race`の段階式に変更。描画端末準備完了、Worker側のWebSocket同期確認、画面側でコンポジタの数字アニメーションを準備した応答を全員から集めてから開始時刻を確定する。
- 開始時刻はサーバー時刻の整数秒へそろえ、オンラインは12秒先を候補にする。端末が表示を準備できても開始余裕が4秒未満なら開始時刻を再設定し、全端末が新しい表示予定を受け取るまで確定しない。表示アニメーションはDOM更新後にスタイルを同期確定してから表示準備応答を送る。
- 端末準備20秒、通信同期10秒、表示同期20秒のタイムアウトを設定。失敗時は全員をロビーへ戻す。入力は開始予定時刻から許可し、開始時刻で予測・権威シミュレーションを始める。オフラインも経過tickではなくwall-clockで動かし、単独開始は4秒後の整数秒に設定。
- `npm run test:countdown`: Chrome 2倍CPU制限の2クライアントで共通開始表示の差0.26ms、両方で3/2/1/GOの独立したCSSタイミングと開始前表示を確認。`npm run check`成功。`npm test`は42/43で、従来からあるiroha乾燥路AI接触テストが唯一失敗。ローカルNodeの5人ルーム試験では全員準備・通信同期・画面同期後の一斉開始が成功。
- 公開済み: source commit `a50317b43ac84c4cf561bab55eadc631caf52f1c`、Pages Deploy run `49294067342`成功。常設Worker version35も公開し、version source commit `2ef369c13290055cb6296669dca3a81f9020f832`。
- `npm run test:worker-countdown`で本番Workerを2クライアント接続し、preparing/syncing/arming/countdown/race全遷移、整数秒epoch、両者一致、両者のdisplayReadyを確認。`npm run test:browser`も全通過。クロックオフセットが大きい実端末、実ネットワーク、スリープ復帰時は引き続き実機確認が必要。
- 追加の本番入力試験ではD1 pulse RTTが約650msとなり、3秒内に権威状態が十分進まない事象を再現。原因を追うとWorkerのcatch-upループが一度のpulseで1物理tickだけ進め、残りの経過tickをスキップしていた。全catch-up tickを処理するよう修正し、D1競合を抑えるためpulseを10Hzへ制限（入力サンプルは維持）したWorker v37を公開。`npm run test:worker-input`で本番権威状態のアクセル・操舵と解除を確認。`npm run test:worker-latency`では遅延後143tickのcatch-up、最新入力ack、33.78m前進を確認。測定pulse RTTは534msで、ネットワーク往復時間の短縮は未達。ローカル予測と遠隔補間で見た目を滑らかにし、サーバーは入力時刻順に追いつく。次にDB経路の処理時間を下げられるかを継続調査する。
- 2026-12-14、Worker host pulseのDB往復を短縮するため、room cacheのrevisionを使った条件付き更新を先に試すよう変更。通常パスはroom行のSELECT+UPDATEからUPDATE単独にし、競合時のみread/mutateへfallback。入力履歴のD1読込とタイムラインcatch-upは保持。Worker v38候補。`npm run check`成功、他42件通過。既知のiroha乾燥AIテスト1件は継続失敗。公開後に本番RTT・入力・catch-upを再計測する。

## 未達・実機確認が必要

1. **公開版の視覚受け入れ** — 代表車GLB、夜間照射、開始中表示、最低画質、オンライン車選択先行をブラウザで確認済み。実機で眩しさ／画質を確認する。
2. **スマホ・タブレット実機の性能受け入れ** — 横向き・高速時のFPS、フレーム時間、発熱、視認性。iPhone 17eとiPad Pro 11-inch (M5)のiOS 27.2 Simulator Safariではショールームを確認したが、物理端末のGPU・熱・長時間走行を検証していない。Playwright/SwiftShaderやMacデスクトップ測定を実機の証拠として扱わない。
3. **低FPSでの姿勢同期** — Physics Workerの入力・予測は検証済み。描画スレッドが重い時のDataChannel送信とミラー/描画を実機で評価し、P2P姿勢が滞る場合はWorkerから直接送れる標準対応を調査する。入力解除、衝突補正、ルーム退出/再戦を公開E2Eで再受け入れする。
4. **実回線のP2P遅延測定** — 同一Macではhost候補直結を確認済み。LAN間、遠距離、携帯回線でRTT選択とジッタ緩衝、WebSocketフォールバックを計測。TURNは資格情報を安全に供給できるまで未設定。
5. **排気／マフラー音の聴感受け入れ** — 公開ビルドで音源読込と排気トランジェント開始をブラウザで確認済み。Web Audio起動・ミュート回帰はPC Chromeで確認。iOS/Android実機のスピーカー経路、音量、エンジンとのミックスは聴感確認する。

## 完了条件

スマホ／タブレット実機での性能・視認性確認、別回線でのP2P/Worker RTT比較、実端末での排気音の聴感受け入れ、運転の爽快感に関する実プレイ確認を証跡付きで完了する。シミュレーターとデスクトップ結果だけで実機受け入れ完了とは扱わない。
