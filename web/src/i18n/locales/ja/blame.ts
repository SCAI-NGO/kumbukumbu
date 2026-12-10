// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "誰が何を書いたか",
  needsConnection: "「誰が何を書いたか」には接続が必要です。オンラインに戻ると使えるようになります。",
  loading: "読み込み中…",
  empty: "このノートは空です。まだ誰も書いていません。",
  sections: "セクション",
  writers: "書いた人",
  writersOf: "{{title}} を書いた人",
  device: "Obsidian の端末",
  agent: "エージェント",
  legend: {
    firstBy_one: "{{name}}：{{n}} セクション",
    firstBy_other: "{{name}}：{{n}} セクション",
    by: "{{name}}：{{n}}",
    firstBefore_one: "{{day}}より前：{{n}} セクション",
    firstBefore_other: "{{day}}より前：{{n}} セクション",
    before: "{{day}}より前：{{n}}",
  },
  dropped: "書き手が {{max}} 回以上変わったため、各行を書いた人の記録は {{when}}に新しく始まりました。それより前の行は、それ以前のものです。",
  since: "Kumbu² はバージョン 0.6.0 から各行を書いた人を記録しています。{{when}}より前の行は、ノートの履歴が保持する期間よりも古いものです。",
  before: "{{when}}より前",
  andOthers: "{{name}} ほか",
  count: {
    before_one: "{{when}}より前、{{n}} 行",
    before_other: "{{when}}より前、{{n}} 行",
    by_one: "{{name}}、{{n}} 行、<when></when>",
    by_other: "{{name}}、{{n}} 行、<when></when>",
  },
} satisfies Messages<typeof en>;
