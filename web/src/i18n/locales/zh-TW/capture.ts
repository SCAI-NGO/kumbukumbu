// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "已分享到 Kumbu²",
  goesTo: "分享的項目會存到",
  save: "儲存到 {{vault}}",
  retry: "再試一次",
  discard: "捨棄",
  saved: "已儲存到 {{vault}} › {{name}}",
  open: "開啟",
  nothing: "目前沒有等待儲存的項目。從其他 App 把文字、連結或檔案分享到 Kumbu²：Android 上可以這樣做；電腦上的 Chrome 或 Edge 則需要先把 Kumbu² 安裝成 App。",
  noVault: "沒有你能寫入的筆記庫可以儲存這個項目。",
  full: "這次分享沒有保留：這台裝置上最多只能有 {{count}} 個分享、共 {{size}} 等待儲存。請先儲存或捨棄等待中的項目，再分享一次。",
} satisfies Messages<typeof en>;
