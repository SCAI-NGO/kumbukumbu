// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "書稿",
  print: "列印或儲存為 PDF…",
  word: "匯出為 Word…",
  loading: "正在讀取筆記…",
  noFolder: "這個資料夾已經不存在了。",
  tooMany: "這個資料夾有 {{count}} 則筆記，超過書稿最多能彙編的 {{most}} 則。請彙編較小的資料夾，或在 compile: 清單中列出各章。",
  listTooLong: "一份手稿最多彙整 {{most}} 則筆記：compile: 清單其餘的部分略過。",
  orderTree: "依樹狀結構的順序。若這裡有筆記在屬性中設定了 compile: 清單，就改依該清單排序。",
  orderListed: "依這個資料夾的 compile: 清單排序。",
  missing: "這個資料夾中找不到：{{names}}",
  empty: "這裡沒有可以彙編的筆記。",
} satisfies Messages<typeof en>;
