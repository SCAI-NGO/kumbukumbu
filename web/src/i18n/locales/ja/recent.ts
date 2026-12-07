// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "最近の変更",
  vaults: "保管庫",
  allVaults: "すべての保管庫",
  changes: "変更",
  things: "変更",
  empty: "最近ここで変更はありません。",
  loading: "読み込み中…",
  findByFlag: "フラグで探す",
  clear: "クリア",
  groups: {
    today: "今日",
    yesterday: "昨日",
    lastWeek: "先週",
    lastMonth: "先月",
    older: "それ以前",
  },
} satisfies Messages<typeof en>;
