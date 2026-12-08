// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/emoji";

export default {
  search: "搜尋表情符號",
  recent: "最近使用",
  loading: "正在載入表情符號…",
  empty: "找不到表情符號",
  skinTone: "膚色",
  remove: "移除圖示",
  vaultIcon: "{{vault}} 的圖示",
  insert: "插入表情符號",
} satisfies Messages<typeof en>;
