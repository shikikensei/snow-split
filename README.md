# SnowSplit

スノーボード同好会の走行会向けの割り勘シミュレーターです。走行会の共通費用とリフト券代を入力すると、参加者ごとの負担額と、誰が誰にいくら支払うかを計算します。

## 機能

- 高速道路代、ガソリン代、駐車場代などの共通費用を、立替者とあわせて登録
- 自家用車を出した人の交通費負担を軽減（なし、全額免除、半額免除、定額割引）
- 一括購入したリフト券代に会社補助（50%）を適用
- 参加者ごとの負担額、立替額、精算金額を表示
- 当日の送金（誰が誰にいくら支払うか）を提案
- 精算結果を LINE に貼り付ける文面としてコピー
- 入力内容をブラウザに自動保存

## 使用方法

1. 走行会名を入力します。
2. 参加メンバーの名前を入力します。自家用車を出した人は、車のアイコンを押して選択します。
3. 車両提供者の割引を選びます。定額割引を選んだ場合は、提供者1人あたりの割引額を入力します。
4. 共通費用ごとに、費目、金額、立替者を入力します。割引の対象は交通費だけです。高速道路代とガソリン代は交通費になります。ほかの費用を交通費にする場合は、その行の車のアイコンを押します。
5. リフト券を一括購入した場合は、単価、一括購入者、幹事を入力します。会社補助は幹事が後日受け取るものとして、当日の送金額に反映します。
6. 「当日の送金」に表示された内容を確認し、「LINE用にコピー」を押して、LINE に貼り付けます。

「＋ 新規」は入力を初期状態（名前が未入力の参加者2人と、金額が未入力の費用2件）に戻し、「サンプル」はサンプルデータを読み込みます。どちらも、現在の入力を置き換える前に確認します。

計算方法は [docs/calculation.md](docs/calculation.md)、要求仕様は [docs/requirements.md](docs/requirements.md) にあります。

## データの取り扱い

計算はすべてブラウザ内で行います。参加者名と費用の情報は、開いている端末のブラウザ（localStorage）にだけ保存し、外部には送信しません。別の端末や別のブラウザには引き継がれません。

## ローカル実行方法

Node.js が必要です。Node.js 22 と 24 でテストの成功を確認しています。GitHub Actions では Node.js 24 を使います。依存パッケージはないため、`npm install` は不要です。

```sh
npm start   # http://localhost:8000/ で確認用サーバーを起動
```

ES Modules を使っているため、`index.html` をファイルとして直接開いても動作しません。確認用サーバー経由で開いてください。ポートを変える場合は `PORT=3000 npm start` とします。

## テスト方法

```sh
npm test
```

Node.js 標準のテストランナーで、次の内容を検査します。

| ファイル | 内容 |
| --- | --- |
| `tests/calculator.test.js` | 精算計算の各ケースと、乱数で作った入力に対する不変条件 |
| `tests/trip.test.js` | 参加者と共通費用の追加・削除、保存データの検査 |
| `tests/share.test.js` | LINE 用の文面 |
| `tests/storage.test.js` | 保存と復元 |
| `tests/site.test.js` | 公開ファイルが外部の URL や通信の API を含まないこと |

## GitHub Pages 公開方法

`main` ブランチに push すると、GitHub Actions がテストを実行し、成功した場合だけ GitHub Pages にデプロイします（`.github/workflows/deploy.yml`）。

初回だけ、次の設定が必要です。

1. GitHub にリポジトリを作成し、このディレクトリの内容を `main` ブランチに push します。
2. リポジトリの Settings > Pages を開き、Build and deployment の Source で「GitHub Actions」を選びます。
3. Actions タブで「Test and deploy to GitHub Pages」が成功したことを確認します。Source の設定より前に実行されて失敗した場合は、「Re-run all jobs」で再実行します。

公開 URL は `https://<ユーザー名>.github.io/<リポジトリ名>/` です。

GitHub Free プランで GitHub Pages を使うには、リポジトリを公開（public）にする必要があります。その場合、ソースコードと公開ページは誰でも閲覧できます。利用者が入力した参加者名と費用は各自のブラウザにだけ保存されるため、リポジトリにも公開ページにも含まれません。

公開するのは `index.html`、`css/`、`js/`、`assets/` だけです。ページには検索エンジン向けの `noindex` を指定しています。

## リポジトリ構成

```text
snow-split/
├── index.html             画面の骨組み
├── css/style.css          スタイル
├── js/
│   ├── main.js            起動処理
│   ├── calculator.js      精算計算（DOM に依存しない純粋関数）
│   ├── trip.js            走行会データの生成、検査、更新
│   ├── storage.js         localStorage への保存と復元
│   ├── share.js           LINE 用の文面
│   ├── format.js          金額の表示形式
│   └── ui.js              画面の描画と操作
├── assets/                雪山のイラストとアイコン
├── tests/                 自動テスト
├── scripts/serve.mjs      ローカル確認用サーバー
├── docs/
│   ├── requirements.md    要求仕様
│   └── calculation.md     精算の計算方法と計算例
├── .github/workflows/deploy.yml   テストとデプロイ
├── CLAUDE.md              Claude Code 向けの開発方針
└── README.md
```
