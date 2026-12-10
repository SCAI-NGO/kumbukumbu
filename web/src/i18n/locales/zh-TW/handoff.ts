// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/handoff";

export default {
  title: "交給代理程式",
  titleOpen: "已交給代理程式",
  titleDone: "代理程式已完成",
  task: "要請代理程式做什麼？",
  hint: "當你請代理程式處理交辦事項時，它會找到這則筆記和其中的任務。",
  hintOthers: "由於這不是你自己的任務，你的代理會將它另外列出，並在執行前先詢問你。",
  readOnly: "你可以閱讀這則筆記，但無法交辦它。",
  withdraw: "撤回",
  clear: "清除",
  hand: "交給代理程式",
  save: "儲存任務",
  again: "再次交辦",
  askedBy: "{{who}} {{when}}交給了代理程式。",
  askedByYou: "你{{when}}交給了代理程式。",
  askedByOthers: "這個筆記庫中的其他人設定或變更了這項任務。",
  askedByUnknown: "這是在 Kumbu² 開始記錄誰寫了什麼之前交給代理程式的。",
  waiting: "正在等待代理程式。",
  doneBy: "{{who}} 在 {{day}} 標為完成。",
  doneByYou: "你在 {{day}} 標為完成。",
  done: "已在 {{day}} 標為完成。",
  voiceSuggestion: "請整理這份口述逐字稿：加上標點、修正文法、分段和標題；保留我的用詞。看不懂的地方請直接問我，不要用猜的。",
} satisfies Messages<typeof en>;
