// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "擷取記錄",
  titleAll: "擷取記錄，所有筆記庫",
  needsConnection: "擷取記錄需要連線。等你恢復連線後就能使用。",
  period: "期間",
  days_one: "{{n}} 天",
  days_other: "{{n}} 天",
  loading: "載入中…",
  none_one: "過去一天內沒有任何擷取。",
  none_other: "過去 {{n}} 天內沒有任何擷取。",
  summaryCaption: "依人員、App 和來源分類的擷取",
  entriesCaption: "擷取記錄，最新的在前",
  columns: {
    fetches: "擷取次數",
    person: "人員",
    app: "App",
    source: "來源",
    last: "最近一次",
    time: "時間",
    status: "狀態",
    size: "大小",
    target: "目標",
  },
  older: "顯示較早的擷取",
  urlAsIs: "原樣提供的 URL",
  noneCell: "無",
} satisfies Messages<typeof en>;
