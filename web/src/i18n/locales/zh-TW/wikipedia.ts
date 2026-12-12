// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "新增條目",
    search: "搜尋維基百科或貼上連結",
    languages: "你的維基百科語言:{{names}}",
    direct: "依你提供的內容新增",
    meanings: "多個含義:顯示",
    already: "已在 <note>{{path}}</note>",
    add_one: "新增 {{n}} 個條目",
    add_other: "新增 {{n}} 個條目",
    added: "已新增為 <note>{{path}}</note>",
    none: "在你的語言的維基百科中找不到結果。",
    into: "新增至 {{folder}}",
    selected: "已選取",
    outcomes: "結果",
    tooMany: "一次最多 {{max}} 個。",
  },
  article: {
    label: "維基百科條目",
    source: "維基百科",
    language: "顯示的語言",
    asOf: "截至 {{date}}",
    licence: "CC BY-SA",
    newer: "維基百科上有較新版本：{{names}}",
    gained: "現在也有{{names}}版",
    update: "更新",
    updated: "已更新。",
    writeAbout: "為此撰寫筆記",
    open: "在維基百科開啟",
    notEdited: "維基百科條目不在此編輯。",
    attribution: "出自維基百科〈{{title}}〉，CC BY-SA 4.0 · <site>原文</site>",
    tooMany: "關於 {{name}} 的筆記已有 99 則；請重新命名其中一則後再試。",
  },
  languages: {
    title: "維基百科語言",
    lead: "條目會以你的語言中第一個有該條目的語言顯示。你的選擇適用於所有裝置。",
    find: "尋找語言",
    chosen: "你的語言(依順序)",
    others: "更多語言",
    up: "將 {{name}} 上移",
    down: "將 {{name}} 下移",
    limit: "請選擇 1 到 {{max}} 種語言。",
    position: "{{name}},第 {{at}} 個,共 {{total}} 個",
  },
} satisfies Messages<typeof en>;
