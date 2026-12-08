// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "歷程記錄 · {{vault}}",
  needsConnection: "歷程記錄需要連線。等你恢復連線後就能使用。",
  tabs: {
    changes: "變更",
    activity: "活動",
    checkpoints: "檢查點",
    trash: "垃圾桶",
    access: "存取",
    fetchLog: "擷取記錄",
  },
  changes: {
    loading: "載入中…",
    things: "變更",
    empty: "最近這裡沒有任何變更。",
  },
  trash: {
    files_one: "{{n}} 個檔案",
    files_other: "{{n}} 個檔案",
    removed: "{{by}} {{ago}}移除",
    goneForGood: "{{ago}}永久刪除",
    restore: "還原",
    deleteOne: "永久刪除 {{name}}…",
    lead_one: "保留 {{n}} 天後就會永久刪除。「還原」會把它放回原來的位置。",
    lead_other: "保留 {{n}} 天後就會永久刪除。「還原」會把它放回原來的位置。",
    restored: "已還原",
    restoredTo: "已將 <name>{{name}}</name> 還原到 {{place}}。",
    loading: "正在載入垃圾桶…",
    things: "已移除的檔案",
    empty: "垃圾桶是空的。",
    emptyButton: "清空垃圾桶…",
    deleteQuestion: "要永久刪除 {{name}} 嗎？",
    emptyQuestion: "要清空 {{vault}} 的垃圾桶嗎？",
    deleteText: "它會立即永久刪除，而不是等到在垃圾桶中的保留期限結束。它的歷程記錄也會一併刪除。這個動作無法復原。",
    emptyText_one: "垃圾桶中的 {{n}} 個項目會立即永久刪除，歷程記錄也會一併刪除。這個動作無法復原。",
    emptyText_other: "垃圾桶中全部 {{n}} 個項目會立即永久刪除，歷程記錄也會一併刪除。這個動作無法復原。",
    deletePermanently: "永久刪除",
    emptyAction: "清空垃圾桶",
  },
} satisfies Messages<typeof en>;
