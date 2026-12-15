# Midnight Viaduct

Google ログインと設定の保存については [設定手順](docs/google-login.md) を参照してください。

昼夜の首都高と峠を走る、ブラウザ向けストリートレース。5地域20レイアウトと28車種を収録。シングルではAI 4台と走行し、オンラインではルームコードを共有して最大5人で対戦できます。

## 起動

Node.js 22.12以上が必要です。Node.js 24 LTSを推奨します。対応ブラウザはWebGL 2を利用できるものです。

```sh
npm ci
npm run dev
```

[http://localhost:5173](http://localhost:5173) を開きます。設定は車を真横から見る3Dモデル、AT/MT、コース図、時間帯の順です。ATは自動変速、MTはQ/Eまたは画面上の−/＋ボタンで変速します。矢印キーまたはWASDで運転し、操舵・速度・アクセル操作に応じてドリフトが自動で発生します。Cはカメラ、Pは画質プリセット切替です。スマートフォンとタブレットでは大きな画面内ボタンで操舵・加速・制動・変速できます。サウンドは最初の操作時にエンジン音とオリジナルBGMを再生し、♪ボタンで切り替えます。オンライン走行中はEnterでチャットを開けます。

### 運転と交通

操舵しないと車はワールド座標上の進行方位を保ちます。道路の方向が変わっても車の進行方位は追従しません。速度、前輪角、ホイールベースから旋回を求め、荷重、速度依存のダウンフォース、路面とドリフトの影響で横加速度に上限を設けます。コーナー手前で減速し、曲がり終わる前に舵を戻してください。ゲーム用の簡略モデルで、後退やスピンの自由走行には対応していません。

時間帯は選択式です。天候はスタート時に晴れ乾燥65%、曇り湿潤35%で抽選します。雨粒を描画せず、曇天用HDRI、霧、路面反射、グリップと制動力を切り替えます。ウェットの制動力はドライの約78%です。ミラーは後方専用の低解像度カメラを左右反転して合成します。前方は青、後方は黄色の矢印でライバルの名前とコース上の距離差を表示します。オンラインの名前は入室前に入力でき、ブラウザの保存が有効なら次回も保持します。

一般車は順位に含まれません。2車線の交互スケジュールと共通乱数シードから走行位置を求め、車同士が横並びで峠を塞がない間隔を保ちます。一般車は車線内を小さく左右に動き、近くの車両のみ描画します。接触時はプレイヤー、AI、一般車の速度と車体損傷に反映し、追突ではプレイヤーの慣性を一部残しつつ車体の通過を防ぎます。一般車も短時間押し出され、ブレーキ灯と火花で接触反応を示します。オンラインではサーバーとクライアントで同じ時刻表と天候を使用します。交通車は車種IDから選び、車種カタログの並び替えで選択がずれないようにしています。AIはコーナーの曲率から制動開始点を決め、前走する一般車に応じて目標車線を切り替えます。

### コースと景観

| コース | レース | 景観 |
| --- | --- | --- |
| C1 Inner Loop | 1周 | 高架・トンネルとPLATEAUの都心建物 |
| Bayshore Line | スプリント | 海上橋・長い直線とPLATEAUの湾岸建物 |
| Daikoku Junction | スプリント | 橋・合流ランプとPLATEAUの横浜建物 |
| Hakone Gradient | スプリント | 箱根周辺の地形、PLATEAUの一部建物と高低差のある高速区間 |
| Iroha Switchbacks | スプリント | 日光周辺の地形と連続ヘアピン |

道路の平面線形はOpenStreetMapを基に補間し、トンネル・橋・K1/K5接続ランプ・雪崩防護シェルターの区間もOSMの道路wayタグとchainageに合わせています。山道の小橋は低い桁と橋脚、シェルターは屋根と柱で描画します。根拠となるway IDと区間距離は `data/route-features.json` に記録し、`npm run test:roads` で全区間を照合します。PLATEAUは建物の形状を収録し、夜間の窓・誘導灯・補完建物をプロシージャルに追加しています。車両はオリジナル3台、Mintの創作車20台、458 Italia、DB11・Mercedes G500・Toyota 4Runner・Mustangの4スキャン車、計28台です。走行性能はゲーム用調整値です。

### 線形の出典と再生成

道路データは [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) の [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) に基づき、[OSRM](https://project-osrm.org/) の経路形状から抽出しています。抽出結果は `data/roads.json` に保存済みです。加工済み道路データも同じライセンスで `/roads.json` から取得できます。各座標は経度、緯度、ゲーム内標高の順です。

| ルート | ゲーム内距離 | 採用した区間 |
|---|---:|---|
| C1 | 13.77 km | 都心環状線の周回 |
| 湾岸 | 25.14 km | 湾岸線と並行する国道357号の一部 |
| 横羽・大黒 | 17.16 km | 羽田線、K1、K5 |
| 箱根 | 13.74 km | ターンパイク箱根と取付道路 |
| 第一いろは坂 | 9.23 km | 国道120号の下りと接続区間 |
| 第二いろは坂 | 12.17 km | 国道120号の上り、明智平バイパスと接続区間 |

逆走と短縮区間を含む20レイアウトです。`npm run test:roads` は各レイアウトの距離、いろは坂のヘアピン数、OSM way参照から派生区間へ投影したトンネル・橋・合流区間、元のOSM/OSRM線に対する中心線の点-線分距離と進行方向、標高の連続性・傾斜を監査します。区間の切り出しはアンカー番号の比率ではなく実距離で行い、上りの短縮ルートも元のOSM chainageに合わせます。現在の最大偏差は都市・箱根が3.3 m、いろは坂が7.1 mです（いろは坂は隣接ヘアピン間隔の調整を含む）。実際の道路規制や交通を再現する用途には使えません。線形更新時は以下を順に実行します。

```sh
node scripts/roads.mjs
npm run terrain
npm run plateau
npm run test:roads
npm run test:clearance
npm test
npm run build
```

## 構成

```text
Browser / Three.js WebGL 2
  ├─ Vite配信物 / 3Dシーン・HUD・ロビー・Web Audio
  ├─ 同一オリジンHTTP / 近傍の都市GLB・峠の地形
  ├─ Physics Dedicated Worker / 固定60 Hz予測・最新入力を50 ms周期で送信
  ├─ Network Dedicated Worker / WebSocket・heartbeat・snapshot集約
  ├─ MessageChannel / Physics WorkerからNetwork Workerへ直接入力を渡す
  └─ WebRTC DataChannel / 近傍ピアへ姿勢表示を直接同期（補助経路）
       ├─ 公開: Cloudflare Worker + D1 / 最大5人、ホスト主導の60 Hzシミュレーション
       └─ ローカル・自前ホスト: Node.js + ws / 最大5人

.
├── index.html                 ロビー・HUD・リザルト
├── src/
│   ├── client/
│   │   ├── main.ts            UI・ミニマップ・操作・予測・補間
│   │   ├── physics.worker.ts  オンライン固定tick・予測・入力送信
│   │   ├── network.worker.ts  WebSocket・heartbeat・room snapshot集約
│   │   ├── render.ts          SSR・ブルーム・速度ブラー・パーティクル
│   │   ├── scene.ts           路面・高架・建物・地形・チャンク管理
│   │   ├── car.ts             車体・車輪・ライト・排気エフェクト
│   │   ├── audio.ts           車種別CC BYエンジン音・オリジナルBGM・風音
│   │   └── style.css          ロビーとレースの見た目
│   ├── shared/
│   │   ├── tracks.ts          20レイアウト・距離サンプリング
│   │   └── physics.ts         車両・AI・通信状態
│   └── server/index.ts        ローカル用HTTP/WebSocketサーバー
│       worker/index.ts        公開用Worker・D1ルーム/入力/チャット
├── scripts/
│   ├── plateau.mjs            PLATEAU配信タイルの抽出・変換・圧縮
│   ├── scans.mjs              CC BY車両スキャンの再取得とDraco圧縮
│   ├── road-audit.mjs         全ルート距離・いろは坂の連続カーブ監査
│   ├── terrain.mjs            標高タイルの取得・ゲーム向け地形生成
│   └── browser-smoke.mjs      本番サーバーに対する操作検証
├── public/city/               変換済みDraco GLB 503件・出典
├── public/audio/              V6/V8/V12/EV等のエンジンループと排気音
├── public/terrain/            箱根といろは坂の背景メッシュ用格子
├── tests/game.test.ts         物理・完走・5人接続・6人目の拒否
└── Dockerfile / compose.yaml / Caddyfile
```

- 描画はWebGL 2を共通基盤に採用しています。Three.jsのPBRに路面・窓のGLSLを追加し、高品質設定では濡れた路面に半解像度のSSRを合成します。車とコースの選択は静止イラストのみを使い、描画エンジン・Three.js・都市メッシュはレース開始までロードしません。PERFORMANCEはSSRと動的キューブ撮影を停止し、PBRテクスチャとHDR環境反射を維持したまま、ブルームを省き、速度ブラーを低コスト化してミラーの描画負荷も下げます。HIGH/ULTRAは街並みの動的反射を更新します。ブルーム、動的FOV、ラジアルブラー、カメラシェイクは速度に連動します。
- 路面は約144〜288 mの区間単位で構築します。反復する支柱・照明・樹木・補完建物をインスタンス化し、メッシュ境界でフラスタムカリングします。都市モデルは車両周辺の最大24タイルを遅延ロードし、範囲外でGPUリソースを解放します。
- 走行はコース沿いの距離と横位置を用いるアーケード物理です。タイヤの横滑り、速度依存のダウンフォース、勾配、荷重移動、サスペンションと壁接触を計算します。高速域の舵角減衰は速度の二乗ではなく速度に対して緩やかにし、速度が高いほど増す旋回余力と慣性のあるドリフトヨーで、少しオーバースピードに感じるカーブも操作で立て直して走れます。40m/s時に半径40mのカーブを乾燥/濡れ両方で通過する回帰試験を追加しました。衝突速度と接触時間からパネル損傷を蓄積し、擦過部は艶が落ち、濃い擦り跡・細い傷・局所変形を描きます。損傷が蓄積すると加速が鈍ります。
- ライバルAIの旋回速度見積もりも新しいタイヤ余力に合わせ、旧11.3から18 m/s²へ引き上げました。全20レイアウトを乾燥/濡れ・目標288km/hでAI走行させ、コース逸脱なしで完走することをテストします。
- 公開Workerは最大5人の部屋、ドライバー別入力、レース状態、チャット/エモートをD1に保存します。プレイヤー同士の入力は別行に分け、ホスト一人だけが各レースtickを進めるため同じ部屋状態への同時書き込みを避けます。接触判定・順位・フィニッシュ時刻は共通のサーバー物理で決まり、クライアント側では確定入力番号以降を予測します。放置部屋と関連データは2時間で削除します。

[Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer) · [SSRPass](https://threejs.org/docs/pages/SSRPass.html)

## PLATEAU・峠地形の再生成

変換済みデータを同梱しているため、初回起動と本番ビルドは以下のコマンドを省略できます。再生成時は公開データの配信先へのネットワーク接続が必要です。

```sh
npm run plateau
npm run terrain
npm run build
```

PLATEAUの1コースだけ更新する場合は `npm run plateau -- c1`、`npm run plateau -- b`、`npm run plateau -- daikoku` または `npm run plateau -- hakone` を使用します。

1. 配信サービスが公開する対象自治体・区の建築物LOD1 3D Tilesを解決し、走行線周辺のタイルだけ取得します。
2. B3DMからGLBとRTC原点を抽出します。ECEF座標をコース原点の東・上・南座標へ変換し、このエリアの標高差を概算補正します。
3. 元データの建物IDごとに走行線周辺を抽出します。道路との干渉を避けるため、車道に重なる建物のバウンディングボックスを除外します。
4. Web表示に不要な属性を落とし、モデルごとのローカル原点へ移動します。頂点の統合とDraco再圧縮を行い、内容ハッシュ付きGLBと出典リンクを含むマニフェストを生成します。取得済みのLOD1 B3DMは材料の色・粗さ情報を持つ一方、調査したサンプルにはUVと画像テクスチャがありません。そのため実行時にPoly HavenのCC0 `Concrete Wall 004` の色・法線・粗さテクスチャをトライプラナー投影し、建物の窓内装・反射表現を重ねています。PLATEAU由来の建物形状と、原データ由来ではない表面テクスチャを区別しています。
5. 箱根・いろは坂の道路縦断は国土地理院のDEM5A/B/C（欠損時DEM10B）に合わせて平滑化し、区間勾配を制限します。確認済みの長いトンネルは旧縦断を保護します。周辺の背景地形はDEM10Bを20 m間隔でサンプリングして格子化し、道路際を滑らかにつなぎます。トンネル内の地上高や構造物の実測標高まではDEM監査で保証しません。走行ルートとミニマップはゲーム独自のデータです。

出典は国土交通省 Project PLATEAUの3D都市モデルおよび国土地理院の標高タイルです。加工した資産には各コースのマニフェストまたは格子JSONに出典を同梱しています。 [PLATEAU配信サービス](https://docs.plateauview.mlit.go.jp/datasets/3d-tiles/) · [PLATEAUサイトポリシー](https://www.mlit.go.jp/plateau/site-policy/) · [地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html#dem)

## 本番ビルドと公開

### 公開デモ

GitHub Pages にゲーム画面を公開します。`main` への push 後、Actions の「Deploy to GitHub Pages」が完了すると以下でアクセスできます。オンライン対戦は別途 Cloudflare Worker に接続します。28車種・20レイアウトの個人プレイとオンライン対戦を利用できます。

**公開デモ:** https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/

### 常設オンライン版

シングルプレイの物理・AI・一般車・接触は専用Web Worker上の固定60Hz tickで動作し、メインスレッドの描画遅延と切り離しています。操舵・ペダルはボタンイベント時に直接Workerへ送り、手動変速の押下はカウントダウン中も保持します。

オンライン対戦はCloudflare Sites WorkerとD1を使用し、1ルーム最大5人で動作します。Workerはルーム、入力、接触、順位、結果の唯一の権威です。オンライン物理予測は専用Worker上の固定60Hz tickで動き、メインスレッドから状態変化した入力を受け取ります。入力はPhysics WorkerからMessageChannel経由でNetwork Workerへ直接渡し、約50ms周期で最新状態をWebSocketへ送ります。WebSocket pulseも専用Workerで管理します。Workerはroom/snapshot配送を一件に集約し、描画が詰まっている間は最新状態で古いsnapshotを置き換えます。専用WorkerはTrackRegistryから選択されたコースだけを実体化します。WebRTC DataChannelは接続できたピアの姿勢描画だけを補助し、順不同・再送なしの36バイト姿勢を約30Hzで送ります。SDP/ICEだけをWorker/D1で中継し、姿勢自体を直接送信します。シグナリング行は最大100ms間隔で回収し、定常時のD1読み出しを抑えます。別Workerプロセスに分かれた対戦では、ホストのD1状態チェックポイントを100ms、参加側の読み直しを50ms間隔で行います。D1読み出しは実測で約120msかかるため、WebSocketフォールバックには遅延が残ります。同じプロセス内の部屋はD1を介さずホストの各pulseで配信します。RTCDataChannelをWorkerへ移譲できるブラウザではPhysics Workerが姿勢とping/pongを直接送受信し、非対応ブラウザはページ側へフォールバックします。相手車は到着ジッターから連続的に調整する2〜12 tickのバッファで補間し、描画は最大350msまで道路座標に沿って外挿します。バッファ適応や再順序パケットで、表示済みの車両位置が後退しないよう制限します。接触予測は描画より短い鮮度260ms・外挿180msに制限します。WebSocket側も別の到着時刻付きsnapshotバッファで3〜9 tick（最大150ms）の補間を行い、速度と経過tickに沿った外挿・前進量制限により、遅延snapshotへの切り替え時に車が飛ぶのを抑えます。RTCとWebSocketの表示経路を切り替える瞬間も、短い追従補間と車速に沿った移動上限を使い、後退やテレポートを防ぎます。DataChannel ping/pongとWorker pulse応答時間（Worker/D1処理を含む）は直近10サンプルの低位20パーセンタイルで比較し、単発のスケジューリング遅延を抑えます。タブ非表示・フォーカス外、P2P測定が3.5秒以上古い、またはP2Pが1.2倍より遅い場合はWebSocketスナップショットへ戻します。ICE失敗、WebRTC非対応、TURN必須のNATではWebSocketへ自動フォールバックします。低FPSのSwiftShader公開診断ではPhysics Worker入力約15〜18Hzを確認しましたが、ページが詰まるとDataChannel姿勢送信は20Hzを保てません。これは実回線のRTT値ではありません。接続確認は `curl -fsS https://midnight-viaduct-online.satinydock256.chatgpt.site/health` で行えます。

既定ではSTUNによる直接接続を試します。公開Workerには `/rtc/ice-servers` を追加し、`TURN_KEY_ID` と `TURN_KEY_API_TOKEN` がsecretとして設定されている場合だけ、Cloudflare Realtime TURNから1時間有効の資格情報を取得します。資格情報はブラウザメモリ内でのみ使い、Worker側でPagesのOriginを検査し、IPハッシュ単位で毎分6回に制限します。secretが未設定、TURN APIが失敗、または接続先が未対応ならCloudflare/Google STUNと権威WebSocket同期を使い続けます。2026-12-15の公開Worker確認では `turn_unavailable` (503) で、現状TURN資格情報は未設定です。直接ICEが成立しないNATではWebSocket同期を使うため、TURN中継が必要な別回線対戦には資格情報の登録が必要です。接続切断時は5秒間のICE回復を待ち、復旧しなければ750msから最大30秒まで段階的に再接続します。TURN資格情報は有効期限の2分前に更新し、未設定時は10分ごとに再確認します。TURN key secretをPagesのビルド変数やソースへ置かないでください。Cloudflare Realtime TURNはSFUと併用しない場合、公式料金でTURNクライアントへの送信1 real-time GBあたり$0.05です。小規模な対戦でも予期せぬ中継利用料金を避けるため、secret投入前にCloudflare側の利用上限と課金設定を確認してください。遠距離ではP2PのRTTがWorker経由より悪化する場合があるので、常に実測値の良い表示経路を選びます。物理状態や衝突をクライアント送信値で確定することはありません。

**公開ゲーム:** https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/<br>
**オンラインサーバー:** `wss://midnight-viaduct-online.satinydock256.chatgpt.site/race`

公開Workerとの通信診断は `npm run test:webrtc` で実行できます。最大5人を試す場合は `TEST_CLIENT_COUNT=5` を指定します。描画を80ms間隔へ落としてネットワーク周期を診断する場合は `TEST_RAF_THROTTLE_MS=80 npm run test:webrtc` を使います。近20Hz周期を必須にする場合は `TEST_REQUIRE_CADENCE=1` も付けます。Pagesの許可Originから実行してください。診断値はアプリ応答時間であり、別回線・実機GPUの性能測定とは区別します。

通常の通信試験は再現性のためSwiftShaderを使います。実GPUで描画負荷も測るときは、Chrome実行ファイルを指定して `TEST_USE_HARDWARE_GPU=1 CHROME_PATH="/path/to/Chrome" npm run test:webrtc` を実行します。SwiftShader時の低フレーム数をネットワーク障害と取り違えないよう、GPU試験と実回線試験の結果は分けて確認してください。

ローカルNode.jsサーバーは開発用にルーム内のSDP/ICEシグナリング中継を備えます（本番Worker/D1の保存・配送特性は再現しません）。低FPSでWebRTCを含む試験は `VITE_RACE_SERVER_URL=ws://127.0.0.1:5173/race npm run dev` で起動してから `TEST_URL=http://127.0.0.1:5173 TEST_RAF_THROTTLE_MS=80 TEST_REQUIRE_CADENCE=1 npm run test:webrtc` を実行します。WebRTCを使わずPhysics Worker入力だけを検査するときは `TEST_ALLOW_NO_RTC=1` を追加します。

GitHub Pagesの本番レース通信先は `.github/workflows/pages.yml` で `wss://midnight-viaduct-room.ztmx7kbmg6.workers.dev/race` に固定しています。常設Workerは `wrangler.online.toml` と `src/worker/index.ts`、APAC配置のD1 `midnight-viaduct-fast` を使用します。D1は読み取りレプリカを有効化し、Workerの `/health` が `d1Read.region`・`primary`・`durationMs` を返します。デプロイ後は `https://midnight-viaduct-room.ztmx7kbmg6.workers.dev/health` を確認してください。ChatGPT Sites版の旧Workerは `.openai/hosting.json` で別管理しています。

### 一時オンラインURL

Mac上で本番サーバーを起動し、Cloudflare Quick Tunnelで一時URLを作れます。別々のターミナルで実行します。

```sh
npm run build
HOST=127.0.0.1 PORT=5271 npm start
cloudflared tunnel --url http://127.0.0.1:5271
```

発行された `https://….trycloudflare.com` を共有します。Nodeサーバーとトンネルの両方、Macとネット接続を維持してください。どれかが止まるとURLは使えなくなり、再発行時にはURLが変わります。常設URL・稼働保証はありません。 [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

### 自前のNode.jsサーバーを使う場合

Cloudflare Sites以外で独自ホストを運用する場合は、既存の`render.yaml` BlueprintまたはDocker設定を使えます。無料Renderはアイドル時に停止するため、常時稼働を求める場合は常時稼働プランを選び、WebSocketと`/health`を公開してください。

ローカルで本番サーバーを起動します。

```sh
npm ci
npm test
npm run build
HOST=127.0.0.1 PORT=5185 npm start
```

[http://127.0.0.1:5185](http://127.0.0.1:5185) でプレイできます。ヘルスチェックは `curl -fsS http://127.0.0.1:5185/health` です。

Linuxの公開ホストにこのフォルダを配置します。Docker Composeが必要です。利用するDNS名をホストの公開アドレスへ向け、TCP 80と443を開放します。Caddyは証明書を管理し、HTTPとWebSocketの両方を同じ公開オリジンで中継します。 [CaddyのHTTPS](https://caddyserver.com/docs/automatic-https) · [WebSocketの中継](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

本番WebSocketは `Origin` を必須とし、`PUBLIC_ORIGINS`（カンマ区切り）または `PUBLIC_ORIGIN` と完全一致する接続だけ受け付けます。Composeでは `https://${RACING_DOMAIN}` を設定します。開発モードは、指定された場合に接続先Hostと一致するOriginを検査します。

```sh
read -r RACING_DOMAIN
export RACING_DOMAIN
docker compose up -d --build
docker compose ps
curl -fsS "https://${RACING_DOMAIN}/health"
```

`read` の実行後は公開するDNS名を入力します。既存のHTTPSプロキシを使う場合、アプリ側の `PUBLIC_ORIGIN` を公開URLに設定し、HTTPと `/race` を同じNode.jsプロセスに向けます。

### ブラウザ検証

```sh
npx playwright install chromium
TEST_URL=http://127.0.0.1:5185 npm run test:browser
```

インストール済みChromeで検証する場合は `CHROME_PATH` に実行ファイルのパスを設定できます。 `SCREENSHOT_DIR` を設定するとスクリーンショットを保存します。

本番成果物の配信経路を確認するには `npm run test:production` を実行します。ビルド後、一時ポートで本番サーバーを起動し、ヘルスチェック、JavaScriptバンドル、PLATEAUタイル、車両・路面素材、WebSocketのOrigin拒否、ルーム作成と終了までを検査してサーバーを停止します。Dockerは不要です。

横向きタッチ走行は、`CHROME_PATH=... TEST_URL=... npm run test:mobile` で電話・タブレット比率を検査します。高速走行、ミラー、タッチ領域と計器の配置、エラー、GPU名、FPS、p95フレーム時間を記録します。SwiftShaderではFPSゲートを適用せず、物理端末の熱やOS画面回転は実機で別途確認してください。手動変速のタッチ確認は `npm run test:browser` に含みます。

公開Workerの完走・接触・リザルト・再戦を通すには `npm run test:worker` を実行します。既定では公開サーバーを使用し、2台の仮想ドライバーで約数分走行します。接続先を変える場合は `RACE_SERVER_URL` と `RACE_ORIGIN` を設定します。

公開WebRTC経路はChromeを使って `npm run test:webrtc` で検査できます。公開ページから2ブラウザでルームを作り、Workerシグナリング、DataChannel接続、バイナリ姿勢受信を確認します。`netdebug=1` を付けた試験ページでは、ネットワーク受信数だけでなく描画側が選んだ姿勢ソース、停止フレーム、tickの逆順も計測します。正常な低遅延経路ではレース描画フレームの90%以上がP2P姿勢を使うことを確認します。通常URLでは診断を記録しません。ICE経路・RTTも出力します。回線の揺らぎを再現する場合は `TEST_RTC_DELAY_MS=100 TEST_RTC_JITTER_MS=60 TEST_RTC_LOSS_RATE=0.15 npm run test:webrtc` のように指定します。試験専用フックがPhysics Worker内の姿勢パケットだけを遅延・ジッター・損失させ、適用数を出力します。`TEST_RTC_BLACKOUT_MS=1200 npm run test:webrtc` はDataChannelと接続状態を保ったまま両端の姿勢送信だけを指定時間止め、WebSocket生存と姿勢再開を検証します。これはアプリ内の送信遮断で、実回線のUDPブラックホール試験ではありません。ICE再接続を検査するときは `TEST_FORCE_RTC_RECONNECT=1 npm run test:webrtc` を使います。試験中に両PeerConnectionを閉じて失敗通知を起こし、再作成された接続のDataChannelが開くことを確認してから走行します。WebSocketフォールバックは `TEST_DISABLE_RTC=1 npm run test:webrtc` で確認できます。実測値はLAN／端末／回線で変わり、同一端末の結果を遠距離の性能保証として扱わないでください。

### 追加の素材と描画設定

Poly HavenのCC0素材を同梱。再取得は `node scripts/materials.mjs` で行います。2Kの路面と1Kの鋼板・コンクリートに、それぞれ色、OpenGL法線、粗さを適用します。 [Asphalt 02](https://polyhaven.com/a/asphalt_02) · [Precast Concrete Wall](https://polyhaven.com/a/precast_concrete_wall) · [Metal Plate 02](https://polyhaven.com/a/metal_plate_02) · [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004) · [利用条件](https://polyhaven.com/license)

画質は画面上部または走行中のPキーで切り替えます。ULTRAはSSR解像度80%、HIGHは50%、PERFORMANCEはSSR・ブルームを停止し、動的反射・ミラー解像度・速度ブラーを軽量化します。PERFORMANCEのテクスチャ自体は低解像度版へ置き換えず、ミップマップを使います。

### 車両の出典

[Snowy Aston Martin V12 DB11](https://sketchfab.com/3d-models/snowy-aston-martin-v12-db11-low-poly-3d-scan-9153b5c077804cffa3edc76f7e05a841) はSircherが映像から復元した車両です。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) のモデルを [Objaverse](https://huggingface.co/datasets/allenai/objaverse) 経由で取得し、座標を変換して車輪・灯火・材質を加工しています。雪の付着は元の撮影時のものです。再取得には `node scripts/scan.mjs` を使います。

[458 Italia by vicent091036](https://sketchfab.com/models/57bf6cc56931426e87494f554df1dab6) を [Three.jsの配布GLB](https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/ferrari.glb) から取得。縮尺・マテリアル・灯火を実行時に変更しています。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

[Mintのスポーツカー](https://mint.gg/free-3d-models/collection/sports-cars-and-supercars/realistic) はCC0の一体型PBRモデルです。読み込み時に元の車輪部分の三角形を取り除き、車種ごとの車軸位置に可動ホイールを配置します。ヘッドライトとテールランプは車体表面に合わせてLED・反射板・レンズを追加します。再取得には `node scripts/vehicles.mjs` を使用します。各車の性能値はゲーム用に設定しています。

追加のスキャン車は [Mercedes-Benz G500 2018 by arttujulin](https://sketchfab.com/3d-models/mercedes-benz-g500-2018-40570e04d85642c886b0ff64ca9b44dd)、[Toyota 4Runner by alban](https://sketchfab.com/3d-models/day-57-toyota-4runner-83a93bf7d87d4b21aae16a65b9014f65)、[Mustang by alban](https://sketchfab.com/3d-models/day-124-mustang-d4074b785cf04718b1f91326779ac16e) です。Objaverse経由で取得し、CC BY 4.0の作者・タイトル・ライセンスがGLB内のメタデータと一致することを確認してから、Draco圧縮しています。再取得には `npm run scans` を使用します。G500は圧縮後約15 MBです。車両カタログのブラウザ検査は28台の切替・25 GLBのロードを確認します。

### 走行・投票・再戦

旋回中にアクセルを戻すと荷重が前に移り、後輪が滑り始めます。W＋Xで半開にして旋回中の滑りを調節できます。ドリフトは操舵・速度・アクセル操作で自動発生し、専用ドリフトボタンはありません。標準ゲームパッドは左スティックで操舵、RTで加速、LTで制動、Y/Xで変速します。MTではギアを保持し、レッドラインで駆動力を制限し、過回転になるシフトダウンを拒否します。走行の参考にしたのは[公式のタイムアタック解説](https://wanganmaxi-official.com/wanganmaxi6rrplus/jp/news/ta-certification-top/01.html)です。挙動の数値は本作独自の設定です。

ルームでは各自が昼夜とコースに投票します。最多票が同数なら候補から抽選し、コース票が全員異なる場合は全20レイアウトから抽選します。先頭車がラインを通過した瞬間に全員の順位が確定します。「ルームに戻る」で接続を維持したまま次のレースに投票できます。

ローカル本番サーバーに対し、5人での決着から再投票・再スタートまでを検証できます。

```sh
TEST_URL=http://127.0.0.1:5194 npm run test:rematch
```

### 市街地の描画と検証

昼夜の空と環境光は Poly Haven の [Kloofendal 48d Partly Cloudy Pure Sky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) と [Qwantani Night Pure Sky](https://polyhaven.com/a/qwantani_night_puresky) の1K HDRI（CC0）。上記の素材取得コマンドで再取得できます。C1・大黒の道路際のビル、横断高架、遮音板、導流帯、緩衝ドラムは演出用の生成物で、現地の実測配置とは異なります。高架への分岐はできません。

起動中のサーバーを対象に、Chrome の実行ファイルを CHROME_PATH、接続先を TEST_URL に指定して `node scripts/benchmark.mjs` で短時間の描画負荷、`npm run test:catalog` で28車種と20コースの切替・GLBロード、`npm run test:traffic` でオンライン中の一般車衝突同期を検証できます。ブラウザ検査は `CHROME_PATH` があればそのChromeを使います。ベンチマークは曇天ウェットを固定してSSR負荷を含めます。`npm run test:environment` は昼夜×晴雨4状態を再現し、必要なら `SCREENSHOT_DIR` に画像を保存します。`npm run test:browser` は本番サーバーで表示、操作、WebSocketの2人接続、SSR、タッチ操作を確認します。

### 走行空間の回帰検査

`npm run test:clearance` は全20レイアウトについて道路を約3mごとに区切り、両端25cmを除く幅、路面から高さ0.25〜3.8mの区間ボックスと景観の三角形との交差を調べます。対象はPLATEAUの圧縮GLB、生成ビル、高架桁、背の高い支柱、橋のケーブル、壁、緩衝ドラム、峠の地形と樹木です。交差時はレイアウトID、対象、該当区間数と代表地点（起点からのm）を表示して失敗します。微小な装飾、車体姿勢による接触、道路外での景観同士の重なり、見た目の自然さは対象外です。

`npm run test:roads` は基本5路線といろは坂上りの長さを確認し、20レイアウトの登録数も検査します。いろは坂の中心線は90m窓の強い方向転換を数える幾何学的な目安で、下り25・上り23、計48か所を検出します。道路管理者の標識番号を個別に地理照合した結果ではありません。日光市観光協会は第一・第二いろは坂に合計48か所の急カーブがあると案内しています。[日光市観光協会](https://www.nikko-kankou.org/public/spot/9)

### 追加検証

`node --import tsx scripts/pace.mjs` で一般車ありのAI4台を全20コースの両天候で走らせます。先頭が15分以内にゴールすることを検証します。起動中の本番サーバーを TEST_URL に指定し、`node scripts/driving-check.mjs` で昼夜と路面状態、`node --import tsx scripts/rematch.mjs` で5人の完走判定と同一接続の再戦を確認します。後者は実時間で数分かかります。

追加したCC0素材は [Overcast Soil Pure Sky](https://polyhaven.com/a/overcast_soil_puresky)、[Japanese Cedar Bark](https://polyhaven.com/a/japanese_cedar_bark)、[Forest Ground 04](https://polyhaven.com/a/forest_ground_04)、[Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) です。都市建物には [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004) の色・法線・粗さテクスチャを投影します。


## マイカーとフレンド

タイトル画面から個人・オンラインを選び、車両、操作設定、コース、時間帯の順に進みます。操作設定ではデフォルトとアカウントの保存内容を切り替えられます。テストコースでは走行中に感度を調整し、「保存」でアカウントに反映します。

Google ログイン後、「マイカー」からベース車を購入し、名前と塗装を変更できます。エンジン、軽量化、タイヤ、エアロは各3段階です。強化は走行性能に反映され、エアロ装着車にはリアウイングを表示します。スキャン車の塗装は元のテクスチャにも影響されます。

初期残高は50,000 CRです。個人戦とオンライン戦の結果に応じて賞金を付与します。オンラインの賞金はサーバーが順位から計算します。個人戦は経過時間を確認した上でクライアントが報告した順位を使用します。未ログイン時の賞金は端末内のみに保存されます。

フレンド画面で数字6桁のコードを交換し、申請を承認します。ルーム内の「フレンドを招待」からオンラインの相手に招待を送れます。相手は参加か拒否を選択できます。ルームコードも数字6桁です。Google ログイン自体は Google Identity Services を使用します。

`npm run test:career-browser` はビルド後、ローカルの2アカウントで車両強化、感度保存、フレンド、招待と入室を検証します。Chrome の実行ファイルは `CHROME_PATH` で指定できます。
