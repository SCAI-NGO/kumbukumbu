// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "コンソール",
  needsConnection: "コンソールには接続が必要です。オンラインに戻ると使えるようになります。",
  welcome: "Kumbu² コンソールです（bash ではなく、読み取り専用）。help でコマンド一覧、help <command> で詳細を表示します。",
  output: "コンソール出力",
  suggestions: "候補",
  commandLine: "コマンドライン",
  command: "コマンド",
  imageFrom: "{{command}} の画像",
  error: "エラー：",
  hiddenAgain: "（再び非表示になったノート）",
  loading: "読み込み中…",
  scheme: "コンソールの配色",
  schemeIs: "コンソールの配色：{{scheme}}",
  schemes: { plain: "標準", green: "グリーン", amber: "アンバー" },
} satisfies Messages<typeof en>;
