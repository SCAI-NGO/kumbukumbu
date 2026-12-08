// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "旗標",
  none: "無旗標",
  label: {
    red: "紅色",
    green: "綠色",
    blue: "藍色",
    purple: "紫色",
    yellow: "黃色",
    white: "白色",
    done: "完成",
    important: "重要",
  },
  name: {
    red: "紅色旗標",
    green: "綠色旗標",
    blue: "藍色旗標",
    purple: "紫色旗標",
    yellow: "黃色旗標",
    white: "白色旗標",
    done: "完成",
    important: "重要",
  },
  chips: {
    label: "依旗標尋找",
    any: "任何旗標",
  },
  line: {
    change: "變更旗標",
  },
  menu: {
    inText: "這個旗標寫在筆記的內文中（{{tag}}），請在那裡修改。",
    readOnly: "你只能閱讀這則筆記。",
  },
  tick: {
    question: "也要在行事曆中標為完成嗎？",
    justFlag: "只改旗標",
    markDone: "標為完成",
  },
  written: {
    label: "已變更旗標",
    removed: "已移除旗標",
    ticked: "已勾選",
    tickedAndDone: "已勾選並標為完成",
    important: "已標為重要",
    flagged: "已標上{{flag}}",
  },
} satisfies Messages<typeof en>;
