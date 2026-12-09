// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "關注變更",
  title: "關注中",
  changes_one: "{{n}} 項變更",
  changes_other: "{{n}} 項變更",
  none: "自上次查看以來沒有新變更",
  markAllSeen: "全部標為已讀",
  gone: "已刪除，不再關注",
  notes: "{{folder}} 中有變更的筆記",
} satisfies Messages<typeof en>;
