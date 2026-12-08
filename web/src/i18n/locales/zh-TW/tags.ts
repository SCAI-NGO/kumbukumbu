// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "標有 #{{tag}} 的筆記",
  },
  rename: {
    action: "重新命名 #{{tag}}…",
    button: "重新命名標籤…",
    title: "重新命名 #{{tag}}",
    inVault: "在筆記庫 {{vault}} 中：內文和屬性中的每個 #{{tag}}，以及其下所有巢狀標籤。",
    newName: "新名稱",
    invalid: "標籤只能由字母、數字、_、- 和 / 組成，不能有空格，也不能全是數字。",
    same: "這已經是它的名稱了，不會有任何變更。",
    merges: "#{{tag}} 已經存在：兩者會合併成一個。",
    looking: "正在尋找會變更的行…",
    none: "{{vault}} 中沒有任何筆記帶有 #{{tag}}。",
    tags_one: "{{count}} 個標籤",
    tags_other: "{{count}} 個標籤",
    found_one: "{{tags}}，分布在 {{count}} 則筆記中",
    found_other: "{{tags}}，分布在 {{count}} 則筆記中",
    notes: "變更的行",
    lineBecomes: "第 {{line}} 行：「{{before}}」變成「{{after}}」",
    lineGoes: "第 {{line}} 行：「{{before}}」會移除，清單中已經有這個標籤",
    leftOut: "維持原樣：",
    reason: {
      structural: "只有能維護筆記庫的人才能變更它的看板",
      frontmatter: "它的屬性寫標籤的方式無法安全地變更；請手動修改",
    },
    submit: "重新命名",
    renamed_one: "已在 {{count}} 則筆記中重新命名 {{renamed}}",
    renamed_other: "已在 {{count}} 則筆記中重新命名 {{renamed}}",
    changedSince: "沒有重新命名任何內容：{{notes}} 在預覽之後有變更。以下是重新產生的預覽。",
    expired: "沒有重新命名任何內容：預覽已過期或已使用過。以下是重新產生的預覽。",
    failed: "{{error}} 以下是重新產生的預覽。",
  },
} satisfies Messages<typeof en>;
