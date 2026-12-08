// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "已開啟的分頁",
  close: "關閉 {{title}}",
  place: "分頁",
  next: "下一個分頁",
  previous: "上一個分頁",
  closeTab: "關閉分頁",
  closeOthers: "關閉其他分頁",
  closedGone: "「{{title}}」已刪除，所以關閉了它的分頁。",
  closedGoneMany: "筆記已刪除，所以關閉了這些分頁。",
} satisfies Messages<typeof en>;
