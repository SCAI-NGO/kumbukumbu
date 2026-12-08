// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "需要你處理",
    discovered: "✦ 為你發現",
    forReference: "參考資訊",
  },
  types: {
    conflict: "同步衝突",
    discovery: "發現",
    question: "問題",
    warning: "警告",
    answer: "回答",
    comment: "留言",
  },
  noTitle: "（無標題）",
  rows: {
    conflictMeta: "{{folder}} · {{date}} 的衝突副本",
    openBoth: "兩者都開啟",
    discoveryMeta: "在 {{note}} · {{folder}}",
    new: "新",
    open: "未處理",
    askItem: "詢問代理程式…",
    mentionsYou: "提及你",
  },
  ask: {
    merge: "請把衝突副本 {{path}} 合併到 {{original}}，然後刪除副本。",
    answer: "請使用 answer-questions 技能，回答 {{path}} 第 {{line}} 行中尚未解答的問題。",
    title: "詢問代理程式",
    lead: "把這段貼到你使用的代理程式中。它會透過 Kumbu² 讀寫這則筆記。",
    request: "請求內容",
  },
  page: {
    offline: "標註區塊需要連線。等你恢復連線後就能使用。",
    loading: "載入中…",
    title: "標註區塊",
    things: "標註區塊",
    empty: "目前沒有等你處理的事。",
    discoveredHint: "你的筆記暗示、卻從未明說的關聯",
    openOnly: "只顯示未處理",
    more_one: "還有 {{n}} 個未顯示。",
    more_other: "還有 {{n}} 個未顯示。",
    near: "這些行看起來像標註區塊，但缺少「>」",
    notCallouts: "不是標註區塊",
    nearMeta: "{{note}} · {{folder}} · 第 {{line}} 行",
  },
} satisfies Messages<typeof en>;
