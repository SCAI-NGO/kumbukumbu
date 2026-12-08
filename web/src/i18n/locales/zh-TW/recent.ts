// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "最近的變更",
  vaults: "筆記庫",
  allVaults: "所有筆記庫",
  changes: "變更",
  things: "變更",
  empty: "最近這裡沒有任何變更。",
  loading: "載入中…",
  findByFlag: "依旗標尋找",
  clear: "清除",
  groups: {
    today: "今天",
    yesterday: "昨天",
    lastWeek: "上週",
    lastMonth: "上個月",
    older: "更早",
  },
} satisfies Messages<typeof en>;
