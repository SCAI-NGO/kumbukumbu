// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "已發布",
  things: "已發布的筆記",
  lead: "你的筆記庫中，任何人拿到連結就能閱讀的筆記，內容是建立副本時的樣子。",
  off: "這台伺服器已關閉發布功能，所以在重新開啟之前，這些連結都讀不到內容。取消發布仍然可以使用。",
  empty: "你發布的筆記會連同連結顯示在這裡。",
  copyFailed: "無法複製連結。",
  snapshot: "{{when}} 的快照",
  linked_one: "{{n}} 則連結的筆記",
  linked_other: "{{n}} 則連結的筆記",
  by: "由「{{name}}」發布",
  openNote: "開啟筆記",
  openPublic: "開啟公開頁面",
  compare: "與副本比較",
  unpublish: "取消發布…",
  changed: "已變更",
  updateCopy: "更新副本",
  copyLink: "複製連結",
  autoOn: "自動更新中",
  autoTurnOn: "自動更新",
  autoOff: "停止自動更新",
} satisfies Messages<typeof en>;
