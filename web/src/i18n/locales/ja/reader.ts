// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "{{when}}時点のスナップショット",
  loading: "読み込み中…",
  off: "このサーバーでは公開ノートを閲覧できません。",
  busy: "試行回数が多すぎます。1 分待ってから、もう一度お試しください。",
  failed: "ノートを読み込めませんでした。後でもう一度お試しください。",
  copyFailed: "コピーできませんでした。テキストを選択して手動でコピーしてください。",
  contents: "目次",
  copyMarkdown: "Markdown としてコピー",
  aiLink: {
    label: "AI 用のリンク",
    valid: "{{time}}まで有効です。それまでは、このリンクを持つ人は誰でもこのノートを読めます。AI に取得させるためのもので、チャットに投稿するためのものではありません。",
    none: "リンクを作成できませんでした。ノートのリンクをもう一度開いてください。",
    failed: "リンクを作成できませんでした。後でもう一度お試しください。",
  },
  form: {
    label: "公開ノートを読む",
    enterCode: "受け取ったコードを入力してください",
    wrong: "このコードでは公開ノートを開けません。",
    read: "読む",
  },
  password: {
    label: "このノートのパスワード",
    enter: "このノートはパスワードを求めています。受け取ったパスワードを入力してください。",
    wrong: "このパスワードではノートを開けません。",
  },
  diagram: {
    tooLarge: "この図は大きすぎるため、ここでは描画できません。",
    draw: "図を描画",
    drawing: "図を描画中…",
    failed: "この図は描画できません：{{reason}}",
    unavailable: "現在、図を描画できません。",
    notShown: "画像を表示できませんでした。",
    hideSource: "ソースを隠す",
    showSource: "ソースを表示",
    fit: "全体を表示",
    fullSize: "実寸",
    alt: "図",
    altOfType: "図（{{type}}）",
  },
} satisfies Messages<typeof en>;
