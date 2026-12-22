# ADR-0077: MUI の中のスタイルの部品を emotion から styled-components に替える

- 日付: 2026-12-22
- 状態: 承認

## 文脈

持ち主の決定で、外部ライブラリは継続的にメンテされているものだけにする（nolumiatask #1409・#1412）。
画面部品の MUI は活発だが、標準で使う emotion は止まっている。2026-12-22 に測った数字:

| 部品 | 最後の安定版 | 直近 6 か月の人の変更 | 弱点 |
|---|---|---|---|
| @mui/material | 2026-11-23 | 67 件・28 人 | なし |
| @emotion/react | 2024-12-09 | 0 件 | なし |
| styled-components | 2026-11-24 | 79 件・10 人 | なし |

## 決定

MUI は残し、MUI が用意している差し替えの部品 `@mui/styled-engine-sc` で styled-components を使う。
`package.json` の `overrides` で `@mui/styled-engine` をこれに差し替える。

## 理由

- 画面のコードは emotion を直に呼んでいないので、書き直しが要らない
- 採らなかった案（持ち主が選んだ）:
  - 自作の画面部品か別の画面部品（Mantine など）へ移る。全画面の書き直しになり、見た目も変わる
  - `@mui/material-pigment-css`。中の @pigment-css/react が emotion に依存し、直近 6 か月の変更も 0 件

## 影響

- `sx` やテーマに疑似クラスを書くときは `'&:hover'` のように `&` を付ける。styled-components では、`&` の無い `':hover'` は子の要素に掛かる
- `@emotion/is-prop-valid` と `@emotion/memoize` は styled-components の依存として残る（弱点は無い）
- サーバー側で画面を描く作りには使えない（MUI の注意書き）。このアプリはブラウザーだけで描く
- MUI の版を上げるときは `@mui/styled-engine-sc` も同じ版に上がったかを lock で見る
