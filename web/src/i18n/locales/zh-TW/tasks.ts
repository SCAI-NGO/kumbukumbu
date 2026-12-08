// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "待辦事項",
    things: "待辦事項",
    loading: "正在讀取你的待辦事項…",
    needsConnection: "待辦事項是在伺服器上讀取的。重新連線後就會再次顯示。",
    empty: "沒有未完成的待辦事項。筆記中每一行像「- [ ] 打電話給銀行」這樣的內容都會顯示在這裡。",
    emptyVault: "{{vault}} 中沒有未完成的待辦事項。",
    vaults: "筆記庫",
    allVaults: "所有筆記庫",
    noDate_one: "無日期 · {{count}}",
    noDate_other: "無日期 · {{count}}",
    ticked: "已完成：{{title}}",
  },
  groups: { overdue: "已逾期", today: "今天", week: "未來 7 天", later: "之後", noDate: "無日期" },
  meta: {
    due: "截止 {{day}}",
    scheduled: "排定於 {{day}}",
    starts: "開始於 {{day}}",
    repeats: "重複：{{rule}}",
    priority: { highest: "最高優先", high: "高優先", medium: "中優先", low: "低優先", lowest: "最低優先" },
  },
  day: { label: "待辦事項" },
  whatsOn: { title: "待辦事項", all: "所有待辦事項" },
} satisfies Messages<typeof en>;
