// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Kumbu² に共有",
  goesTo: "共有したものの保存先",
  save: "{{vault}} に保存",
  retry: "再試行",
  discard: "破棄",
  saved: "{{vault}} › {{name}} に保存しました",
  open: "開く",
  nothing: "保存を待っているものはありません。ほかのアプリからテキスト、リンク、ファイルを Kumbu² に共有できます。Android と、パソコンの Chrome または Edge で、Kumbu² をアプリとしてインストールすると使えます。",
  noVault: "これを保存できる、書き込み可能な保管庫がありません。",
  full: "この共有は保持されませんでした。この端末で待機できるのは最大 {{count}} 件、合計 {{size}} までです。待機中のものを保存するか破棄してから、もう一度共有してください。",
} satisfies Messages<typeof en>;
