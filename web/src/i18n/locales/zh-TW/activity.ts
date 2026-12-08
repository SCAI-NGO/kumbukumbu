// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "你", others: "其他人", agents: "代理程式" },
  chart: {
    legend: "圖例",
    summary: "{{day}}：{{counts}}",
    count: "{{series}} {{n}}",
    days: "每日寫入次數。用方向鍵切換日期。",
  },
  page: {
    offline: "活動圖表需要連線到伺服器。",
    intro_one: "過去 {{n}} 天內每天寫入的筆記與檔案數。一則筆記中每段連續的寫作只算一次，不論儲存了幾次。",
    intro_other: "過去 {{n}} 天內每天寫入的筆記與檔案數。一則筆記中每段連續的寫作只算一次，不論儲存了幾次。",
    vaults: "筆記庫",
    allVaults: "所有筆記庫",
    quiet: "這段期間沒有任何寫入。寫入次數從 Kumbu² 0.9.0 起開始計算。",
  },
} satisfies Messages<typeof en>;
