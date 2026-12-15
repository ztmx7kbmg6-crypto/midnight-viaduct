# Google ログインと設定保存

Google Identity Services のボタンで取得した ID トークンをサーバーで検証します。Google のアカウント識別子を保存先のキーとして使います。署名、発行元、宛先、有効期限、使い捨て nonce を確認します。Google のパスワードやクライアントシークレットは必要ありません。

## Google 側の設定

1. [Google Auth Platform](https://console.cloud.google.com/auth/overview) でプロジェクトを選び、アプリ名と連絡先を設定します。テスト公開の場合は利用者をテストユーザーに追加します。
2. [Clients](https://console.cloud.google.com/auth/clients) で Web application のクライアントを作成します。Authorized JavaScript origins に `https://ztmx7kbmg6-crypto.github.io` を登録します。パスは含めません。
3. ローカルでも使う場合は `http://localhost` と `http://localhost:5173` を追加します。
4. 公開アプリの設定でホームページとプライバシーポリシーを求められたら、ゲームの公開 URL と `https://ztmx7kbmg6-crypto.github.io/midnight-viaduct/privacy.html` を指定します。Google が求める公開設定やドメイン確認はプロジェクトの状態に応じて行います。

## Cloudflare に設定

作成した Web クライアント ID を Worker の環境変数 `GOOGLE_CLIENT_ID` に設定します。ID は公開可能な値です。クライアントシークレットは入力しないでください。Cloudflare ダッシュボードで設定するか、リポジトリで次を実行してプロンプトに ID を入力します。

```sh
npx wrangler deploy --config wrangler.online.toml
npx wrangler secret put GOOGLE_CLIENT_ID --config wrangler.online.toml
```

secret put は Worker の新しいバージョンを即時公開します。既存の D1 を使い、認証用テーブルは初回利用時に作成します。GitHub Pages のビルドに Google の設定値を入れる必要はありません。設定後はゲームの「アカウント」からログインし、現在の設定を保存できます。

## ローカル起動

```sh
read -r GOOGLE_CLIENT_ID
export GOOGLE_CLIENT_ID
npm run dev
```

`http://localhost:5173` を開きます。ローカルデータは `.data/accounts.sqlite` に保存します。保存先は `MV_ACCOUNT_DB` で変更できます。Node.js の SQLite 対応が必要です。

## 保存の動作

現在はドライバー名、車両、変速、操舵方式、感度、画質を手動で保存・読み込みできます。既存の設定はログイン時に自動で上書きしません。別端末から更新された場合は競合を通知します。マイカー、塗装、強化、残高、フレンドは別のアカウントデータとして自動保存します。操作設定の保存は「アカウント」またはテストコースの保存ボタンから行います。

セッションは30日有効のランダムなトークンです。ブラウザの localStorage に保存し、サーバーにはハッシュだけを保存します。ログアウトは現在のセッションを無効化します。アカウント削除は保存設定と全セッションを削除します。

## 参照

- [Google Identity Services の設定](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)
- [Google ID トークンの検証](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [Cloudflare Worker の secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
