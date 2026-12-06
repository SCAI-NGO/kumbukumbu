// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "すぐに反映されます。この端末にのみ保存されます。",
  language: {
    title: "言語",
    label: "Kumbu² の表示言語",
    browser: "ブラウザーの言語（{{language}}）",
    notes: "ノートは書いたままの内容で表示されます。エラーなどサーバーからのメッセージは英語です。",
  },
  theme: {
    title: "テーマ",
    mode: "モード",
    followSystem: "システムに合わせる",
    dark: "ダーク",
    light: "ライト",
    whichSlot: "選択するテーマ",
    atNight: "夜間",
    byDay: "日中",
    atNightGrid: "夜間のテーマ",
    byDayGrid: "日中のテーマ",
    darkGrid: "ダークテーマ",
    lightGrid: "ライトテーマ",
  },
  textSize: {
    title: "文字サイズ",
    zoom: "インターフェース",
    reader: "閲覧モード",
    write: "編集モード",
    percent: "{{value}}%",
    pixels: "{{value}} px",
    readerSample: "いろはにほへと　ちりぬるを。ここで選んだ大きさで表示されます。",
    writeSample: "## 編集モード（**Markdown**）",
    reset: "既定値に戻す",
  },
} satisfies Messages<typeof en>;
