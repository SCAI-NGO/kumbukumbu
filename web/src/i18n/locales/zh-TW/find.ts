// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "無法理解 {{form}}；具名群組請寫 $<name>，編號群組請寫 $1，整個相符內容請寫 $&，錢字號請寫 $$",
  bar: {
    label: "在筆記中尋找",
    find: "尋找",
    noMatches: "沒有相符項目",
    atOf: "第 {{at}} 個，共 {{total}} 個",
    atOfMore: "第 {{at}} 個，共 {{total}}+ 個",
    replaced_one: "已取代 {{count}} 個。{{status}}",
    replaced_other: "已取代 {{count}} 個。{{status}}",
    matches: "相符項目",
    previous: "上一個相符項目",
    next: "下一個相符項目",
    close: "關閉尋找",
    withKeys: "{{name}}（{{keys}}）",
    matchCase: "大小寫須相符",
    wholeWord: "全字拼寫須相符",
    regex: "規則運算式",
    replace: "取代",
    replaceWith: "取代為",
    replaceAll: "全部取代",
  },
} satisfies Messages<typeof en>;
