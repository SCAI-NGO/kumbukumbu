// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "タスク",
    things: "タスク",
    loading: "タスクを読み込んでいます…",
    needsConnection: "タスクはサーバーで読み込まれます。オンラインに戻ると再び表示されます。",
    empty: "未完了のタスクはありません。ノートの「- [ ] 銀行に電話する」のような行がここに表示されます。",
    emptyVault: "{{vault}} に未完了のタスクはありません。",
    vaults: "保管庫",
    allVaults: "すべての保管庫",
    noDate_one: "日付なし・{{count}}",
    noDate_other: "日付なし・{{count}}",
    ticked: "完了：{{title}}",
  },
  groups: { overdue: "期限切れ", today: "今日", week: "今後7日間", later: "それ以降", noDate: "日付なし" },
  meta: {
    due: "期限 {{day}}",
    scheduled: "予定 {{day}}",
    starts: "開始 {{day}}",
    repeats: "繰り返し：{{rule}}",
    priority: { highest: "最優先", high: "優先度：高", medium: "優先度：中", low: "優先度：低", lowest: "優先度：最低" },
  },
  day: { label: "タスク" },
  whatsOn: { title: "タスク", all: "すべてのタスク" },
} satisfies Messages<typeof en>;
