// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "主控台",
  needsConnection: "主控台需要連線。等你恢復連線後就能使用。",
  welcome: "Kumbu² 主控台：不是 bash，而且是唯讀的。輸入 help 查看指令，輸入 help <command> 查看詳細說明。",
  output: "主控台輸出",
  suggestions: "建議",
  commandLine: "命令列",
  command: "指令",
  imageFrom: "來自 {{command}} 的圖片",
  error: "錯誤：",
  hiddenAgain: "（又被隱藏的筆記）",
  loading: "載入中…",
  scheme: "主控台配色",
  schemeIs: "主控台配色：{{scheme}}",
  schemes: { plain: "標準", green: "綠色", amber: "琥珀色" },
} satisfies Messages<typeof en>;
