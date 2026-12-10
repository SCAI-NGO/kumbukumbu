// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "原稿",
  print: "印刷または PDF として保存…",
  word: "Word として書き出す…",
  loading: "ノートを読み込んでいます…",
  noFolder: "このフォルダーはもうありません。",
  tooMany: "このフォルダーには {{count}} 件のノートがあり、原稿にまとめられる {{most}} 件を超えています。小さいフォルダーをまとめるか、compile: リストで章を指定してください。",
  listTooLong: "原稿にまとめられるノートは最大{{most}}件です。compile: リストの残りは省かれます。",
  orderTree: "ツリーの順です。プロパティに compile: リストがあるノートがここにあれば、その順になります。",
  orderListed: "このフォルダーの compile: リストの順です。",
  missing: "このフォルダーに見つかりません: {{names}}",
  empty: "ここにはまとめるノートがありません。",
} satisfies Messages<typeof en>;
