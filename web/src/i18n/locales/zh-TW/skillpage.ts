// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "{{when}} 的快照",
  download: "下載為 .zip",
  downloadFailed: "無法下載 .zip；請重新開啟連結再試一次。",
  scripts: "這個技能包含腳本。Kumbu² 絕不會執行它們，但你交給技能的執行環境可能會。",
  add: "加入我的技能",
  needsAccount: "需要這台伺服器上的帳號。",
  files: "檔案",
  loading: "載入中…",
  none: "這個連結無法開啟分享的技能：代碼錯誤，或這個技能已不再分享。",
  off: "這台伺服器無法開啟分享的技能。",
  busy: "嘗試次數太多，請稍等一分鐘再試。",
  failed: "無法載入技能，請稍後再試。",
} satisfies Messages<typeof en>;
