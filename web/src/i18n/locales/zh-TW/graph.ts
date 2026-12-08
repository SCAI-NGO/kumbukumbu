// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "關聯圖",
  close: "關閉關聯圖",
  options: "關聯圖選項",
  depth: "深度",
  depthOf: "深度 {{depth}}",
  more: "選項",
  list: "清單",
  fit: "符合大小",
  sizeBy: "大小依據",
  sizes: { links: "連結", backlinks: "反向連結", length: "長度" },
  toggles: { days: "每日筆記", attachments: "附件", ghosts: "幽靈節點", preview: "預覽", suggestions: "建議" },
  needsConnection: "關聯圖需要連線。等你恢復連線後就能使用。",
  couldNotDraw: "無法繪製關聯圖。",
  drawing: "正在繪製關聯圖…",
  noLinks: "還沒有連結",
  neighbours: "相鄰筆記",
  ghostInList: "{{title}}<dim>，尚無筆記</dim>",
  other: {
    otherVault: "另一個窗格：在其他筆記庫中",
    notConnected: "另一個窗格：沒有關聯",
    farther: "另一個窗格：相距超過 {{n}} 步",
    steps_one: "另一個窗格：相距 {{n}} 步",
    steps_other: "另一個窗格：相距 {{n}} 步",
  },
  similarity: {
    busy: "未測量相似度：伺服器忙碌中，請稍後再試。",
    preparing: "尚未測量相似度：語意搜尋正在準備中",
    notMeasured: "未測量相似度",
    notMeasuredBecause: "未測量相似度：{{reason}}",
    measured_one: "已測量 {{links}} 個連結中 {{measured}} 個的相似度",
    measured_other: "已測量 {{links}} 個連結中 {{measured}} 個的相似度",
  },
  canvas: {
    graphOf: "{{title}} 的關聯圖",
    ghost: "{{title}}，尚無筆記",
    node_one: "{{title}}，{{in}} 個連入連結，{{out}} 個連出連結",
    node_other: "{{title}}，{{in}} 個連入連結，{{out}} 個連出連結",
    query_one: "{{title}}，查詢，{{in}} 個連入連結，{{out}} 個連出連結",
    query_other: "{{title}}，查詢，{{in}} 個連入連結，{{out}} 個連出連結",
    suggested: "建議的連結：{{title}}",
  },
  preview: {
    noNote: "尚無筆記",
    changed: "{{ago}}變更",
  },
  card: {
    openBeside: "在旁邊開啟",
  },
  suggestion: {
    hidden: "已隱藏：不會再建議",
    similar: "意思相近，但沒有連結",
    addLink: "新增連結",
    notRelated: "不相關",
  },
} satisfies Messages<typeof en>;
