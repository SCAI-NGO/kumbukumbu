// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² 無法載入 {{version}} 版。請重新整理頁面，或詢問你的管理員。",
    dismiss: "關閉",
    label: "更新",
    available: "Kumbu² {{version}} 已推出",
    update: "更新",
    updatedLabel: "已更新",
    updated: "已更新到 {{version}}",
  },
  installHint: { label: "將 Kumbu² 安裝成 App", how: "怎麼做", notNow: "現在不要" },
} satisfies Messages<typeof en>;
