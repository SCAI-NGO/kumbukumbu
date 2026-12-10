// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "誰寫了什麼",
  needsConnection: "「誰寫了什麼」需要連線。等你恢復連線後就能使用。",
  loading: "載入中…",
  empty: "這則筆記是空的：還沒有人在裡面寫過東西。",
  sections: "段落",
  writers: "撰寫者",
  writersOf: "{{title}} 的撰寫者",
  device: "Obsidian 裝置",
  agent: "代理程式",
  legend: {
    firstBy_one: "{{name}}：{{n}} 個段落",
    firstBy_other: "{{name}}：{{n}} 個段落",
    by: "{{name}}：{{n}}",
    firstBefore_one: "{{day}}之前：{{n}} 個段落",
    firstBefore_other: "{{day}}之前：{{n}} 個段落",
    before: "{{day}}之前：{{n}}",
  },
  dropped: "因為撰寫者變更超過 {{max}} 次，每一行撰寫者的記錄從 {{when}} 重新開始；在那之前的行都比這個時間更早。",
  since: "Kumbu² 從 0.6.0 版起記錄每一行是誰寫的；{{when}}之前的行，比筆記歷程記錄所保留的時間還要早。",
  before: "{{when}}之前",
  andOthers: "{{name}} 等人",
  count: {
    before_one: "{{when}}之前，{{n}} 行",
    before_other: "{{when}}之前，{{n}} 行",
    by_one: "{{name}}，{{n}} 行，<when></when>",
    by_other: "{{name}}，{{n}} 行，<when></when>",
  },
} satisfies Messages<typeof en>;
