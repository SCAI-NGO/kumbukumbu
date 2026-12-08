// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "{{when}} 的快照",
  loading: "載入中…",
  off: "這台伺服器無法閱讀已發布的筆記。",
  busy: "嘗試次數太多，請稍等一分鐘再試。",
  failed: "無法載入筆記，請稍後再試。",
  copyFailed: "無法複製。請選取文字後手動複製。",
  contents: "目錄",
  copyMarkdown: "複製為 Markdown",
  aiLink: {
    label: "給 AI 的連結",
    valid: "有效期限至 {{time}}。在那之前，任何拿到這個連結的人都能閱讀這則筆記：這是讓 AI 擷取用的，不要貼到聊天室裡。",
    none: "無法建立連結：請重新開啟筆記的連結。",
    failed: "無法建立連結，請稍後再試。",
  },
  form: {
    label: "閱讀已發布的筆記",
    enterCode: "輸入你拿到的代碼",
    wrong: "這個代碼無法開啟已發布的筆記。",
    read: "閱讀",
  },
  password: {
    label: "這則筆記的密碼",
    enter: "這則筆記需要密碼。請輸入你拿到的密碼。",
    wrong: "這組密碼無法開啟筆記。",
  },
  diagram: {
    tooLarge: "這張圖表太大，無法在這裡繪製。",
    draw: "繪製圖表",
    drawing: "正在繪製圖表…",
    failed: "無法繪製這張圖表：{{reason}}",
    unavailable: "目前無法繪製圖表。",
    notShown: "無法顯示圖片。",
    hideSource: "隱藏原始碼",
    showSource: "顯示原始碼",
    fit: "符合大小",
    fullSize: "實際大小",
    alt: "圖表",
    altOfType: "圖表（{{type}}）",
  },
} satisfies Messages<typeof en>;
