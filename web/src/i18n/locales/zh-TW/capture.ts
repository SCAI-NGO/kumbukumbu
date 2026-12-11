// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "已分享到 Kumbu²",
  goesTo: "分享的項目會存到",
  note: "筆記",
  inbox: "Inbox",
  choose: "選擇其他筆記…",
  newNote: "新增筆記…",
  back: "返回",
  name: "名稱",
  folder: "資料夾",
  topLevel: "{{vault}}（最上層）",
  useName: "使用這個名稱",
  exists: "已經有名為 {{name}} 的筆記了。",
  badName: "名稱不能是空白，也不能包含 /。",
  empty: "這裡沒有筆記。",
  saveTo: "儲存到 {{vault}} › {{note}}",
  retry: "再試一次",
  discard: "捨棄",
  saved: "已儲存到 {{vault}} › {{name}}",
  open: "開啟",
  nothing: "目前沒有等待儲存的項目。從其他 App 把文字、連結或檔案分享到 Kumbu²：Android 上可以這樣做；電腦上的 Chrome 或 Edge 則需要先把 Kumbu² 安裝成 App。",
  noVault: "沒有你能寫入的筆記庫可以儲存這個項目。",
  full: "這次分享沒有保留：這台裝置上最多只能有 {{count}} 個分享、共 {{size}} 等待儲存。請先儲存或捨棄等待中的項目，再分享一次。",
} satisfies Messages<typeof en>;
