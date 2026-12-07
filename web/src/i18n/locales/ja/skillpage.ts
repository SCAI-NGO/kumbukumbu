// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "{{when}}時点のスナップショット",
  download: ".zip でダウンロード",
  downloadFailed: ".zip をダウンロードできませんでした。リンクをもう一度開いて再試行してください。",
  scripts: "このスキルにはスクリプトが含まれています。Kumbu² がそれを実行することはありませんが、スキルを渡したハーネスは実行する可能性があります。",
  add: "スキルに追加",
  needsAccount: "このサーバーのアカウントが必要です。",
  files: "ファイル",
  loading: "読み込み中…",
  none: "このリンクでは共有スキルを開けません。コードが間違っているか、スキルの共有が終了しています。",
  off: "このサーバーでは共有スキルを開けません。",
  busy: "試行回数が多すぎます。1 分待ってから、もう一度お試しください。",
  failed: "スキルを読み込めませんでした。後でもう一度お試しください。",
} satisfies Messages<typeof en>;
