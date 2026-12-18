# オルグ（kenmo.org、00c.org）サイトプラグイン（Siki）

Siki で [嫌儲.org](https://kenmo.org/)（`kenmo.org`）と `00c.org` の板とスレッド、過去ログ倉庫を閲覧し、レスの書き込みとスレッドの作成をするためのサイトプラグインです。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが通信する先は `kenmo.org` と `00c.org` だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「オルグ (kenmo.org, 00c.org)」を導入します。

以前の Siki に内蔵されていた kenmo.org の対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、そのまま開けます（ホスト、板とスレッドのキー、レスの番号は内蔵と同じです。ログは `kenmo.org` と `00c.org` で別々です）。

## 書き込むもの

書き込みは、利用者が Siki で書き込みの操作をしたときだけ行います。送る先と項目は次のとおりで、以前の内蔵の対応（Siki の 2ch 式の書き込み）と同じです。`<ホスト>` は板のホスト（`kenmo.org` か `00c.org`）です。

| 操作 | 送る先 | 送る項目 |
| --- | --- | --- |
| レス | `POST https://<ホスト>/test/bbs.cgi` | `submit=書き込む`、時刻（`time`。50〜80 秒前）、板（`bbs`）、スレッド（`key`）、名前（`FROM`）、メール（`mail`）、本文（`MESSAGE`） |
| スレッドの作成 | `POST https://<ホスト>/test/bbs.cgi` | `submit=新規スレッド作成`、時刻、板、名前、メール、本文、題名（`subject`） |

- フォームは Shift_JIS で送ります。Shift_JIS にない文字は数値文字参照（`&#…;`）にし、`〜` と `～` は `&#12316;` にします。ヘッダーは `referer`（スレッドか板の URL）、`content-type: application/x-www-form-urlencoded`、`accept: */*`、`upgrade-insecure-requests: 1` です。
- 応答の題名が「書きこみました」のときに、書き込めたものとします。`X-ResNum` ヘッダーがあれば、その番号を自分の書き込みとして Siki に伝えます。
- 「書き込み確認」のページが返ったときは Siki が確認を出し、確認のページの隠し項目（`<!-- 2ch_X:cookie -->` のとき）を、確認して書き込むときにいっしょに送ります（プラグインの保存領域に置き、書き込めたら消します）。
- 「認証」「同意」を求められたときは確認にします。応答が `kenmo.org` か `00c.org` の https の URL だけのときは、その URL を Siki のブラウザで開きます。
- エラーの題名と本文（`ERROR`）はそのまま Siki のエラーとして表示します。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://<ホスト>/<板>/` | 板のスレッドの一覧 |
| `https://<ホスト>/test/read.cgi/<板>/<スレッド>/` | スレッド |
| `https://<ホスト>/test/read.cgi/<板>/<スレッド>/<番号>` | スレッドの指定したレス（`<番号>-<番号>` は先頭のレス） |
| `https://<ホスト>/<板>/dat/<スレッド>.dat` | スレッド |

`<ホスト>` は `kenmo.org` か `00c.org` です。`test`、`search`、`login`、`auth`、`cert`、`kako`、`sparrow` は板にしません（以前の内蔵の対応と同じ）。

## 動作

- User-Agent は付けません（ワークスペースの読み取りの User-Agent を使います。以前の内蔵の対応と同じ）。
- 板名と名無しの名前は `SETTING.TXT` の `BBS_TITLE`、`BBS_NONAME_NAME` から読みます。
- 一覧は `lastmodify.txt` から読み、最終書き込みの時刻も使います。`lastmodify.txt` が読めないときだけ `subject.txt` を読みます。タイトルの末尾の `[xxx★]` は、スレッドを立てた人として分けて表示します。
- スレッドは `dat/<スレッド>.dat` を読みます。最初は全体を読み、dat のバイト数を Siki に覚えてもらいます（`ThreadPage.cursor`）。更新では、覚えたバイト数の 1 バイト前から `Range` で読み、そこが改行なら続きのレスだけを足します。改行でなければ全体を読み直します。新しいレスがなければ何も変えません。
- スレッドのタイトルの末尾の `[xxx★]` か `[5桁以上の数字]` は、スレッドを立てた人として分けます（以前の内蔵の対応と同じ）。
- 過去ログになったスレッドはサイトが `kako/` に移すので、そこから読んで過去ログとして開きます。
- 名前のあとの slip は Siki が分けて表示します（`siki.thread.slip`）。
- 過去ログ倉庫は板の `dat/9244000000.dat` を読みます。

以上の読み取りと書き込みには、SDK の 2ch 互換の部品（`@romtenma/siki-site-plugin-sdk/bbs2ch`）を使っています。

### 内蔵の対応から変わったこと

- 一覧の取得元（`lastmodify.txt` か `subject.txt`）を選ぶ設定はなくなりました。`lastmodify.txt` を使い、読めないときだけ `subject.txt` を読みます。
- 自分の書き込みの判定に使える応答のヘッダーは `X-ResNum` だけです（内蔵は `X-PosterID` なども見ていました）。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。サイトと同じ形の応答を試験の中で作り、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/kenmo_org-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。書き込みの宣言（`siki.post`）を変えたときは、登録一覧の `post` も合わせます。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。2ch 互換の部品（`@romtenma/siki-site-plugin-sdk/bbs2ch`）とスレッドを立てた人（`ThreadPage.author`）を扱える版の SDK が要ります。

## ライセンス

MIT
