// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "立即套用，只保存在這台裝置上。",
  language: {
    title: "語言",
    label: "Kumbu² 的語言",
    browser: "瀏覽器的語言（{{language}}）",
    notes: "你的筆記會維持你寫下時的樣子。伺服器傳來的訊息（例如錯誤）會以英文顯示。",
  },
  theme: {
    title: "主題",
    mode: "模式",
    followSystem: "跟隨系統",
    dark: "深色",
    light: "淺色",
    whichSlot: "要選擇哪個主題",
    atNight: "夜間",
    byDay: "日間",
    atNightGrid: "夜間主題",
    byDayGrid: "日間主題",
    darkGrid: "深色主題",
    lightGrid: "淺色主題",
  },
  textSize: {
    title: "文字大小",
    zoom: "介面",
    reader: "閱讀模式",
    write: "寫作模式",
    percent: "{{value}}%",
    pixels: "{{value}} px",
    readerSample: "下班後去夜市買一杯珍奶，文字會以你在這裡選擇的大小顯示。",
    writeSample: "## 寫作模式，使用 **Markdown**",
    reset: "恢復預設值",
  },
} satisfies Messages<typeof en>;
