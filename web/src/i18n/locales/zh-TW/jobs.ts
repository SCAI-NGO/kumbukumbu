// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "語意搜尋",
    pdfText: "讀取 PDF",
    driveIndex: "為雲端硬碟建立索引",
    reEncryption: "重新加密",
    pdfNotes: "將 PDF 轉成筆記",
    other: "背景工作",
  },
  section: {
    needs: "需要你處理",
    running: "進行中",
    waiting: "等待中",
    paused: "已暫停",
  },
  reason: {
    failed: "無法建立索引的檔案：{{n}}。只能依字詞找到。",
    budget: "本月的語意搜尋預算已用完。將於 {{date}} 自動繼續；在此之前，尚未建立索引的內容可依字詞找到。",
    rate: "此伺服器限制每分鐘的 token 數，因此進行得較慢。",
    providerDown: "嵌入模型或其供應商沒有回應。一旦有回應就會自動繼續。",
    modelPreparing: "嵌入模型仍在載入，會自動開始。",
    sidecarDown: "PDF 讀取器沒有回應。一旦有回應就會自動繼續。",
    nextCheck: "將在 15 分鐘內下次檢查雲端硬碟時繼續。",
    retry: "上次嘗試失敗。伺服器會自動再試。",
    unauthorised: "雲端硬碟的伺服器拒絕了密碼，因此不再檢查此雲端硬碟。",
    outOfSpace: "你的儲存空間已滿，因此此雲端硬碟的其餘部分不會建立索引。",
    turn: "正在排隊等候。",
  },
  page: {
    intro: "伺服器仍在為你的筆記庫進行的工作。你可以離開，工作會繼續。",
    offline: "離線時，此頁面無法詢問伺服器正在做什麼。",
    emptyTitle: "沒有進行中的工作",
    empty: "你的所有筆記和 PDF 都已建立索引。",
    left: "還剩 {{n}}",
    of: "{{done}} / {{total}}",
    pages: "第 {{done}} 頁，共 {{total}} 頁",
    showQueue: "顯示佇列",
    showFailed: "顯示是哪些",
    hide: "隱藏檔案",
    now: "現在",
    more: "還有 {{n}} 個",
    queueEmpty: "佇列是空的。",
    retry: "再試一次",
    driveSettings: "開啟雲端硬碟設定",
    review: "檢閱草稿",
    openNote: "開啟筆記",
  },
  side: {
    working: "正在背景處理",
    needs_one: "{{n}} 項背景工作需要你處理",
    needs_other: "{{n}} 項背景工作需要你處理",
  },
} satisfies Messages<typeof en>;
