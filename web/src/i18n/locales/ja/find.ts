// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} を解釈できません。名前付きグループには $<name>、番号付きグループには $1、一致全体には $&、ドル記号には $$ と書いてください",
  bar: {
    label: "ノート内を検索",
    find: "検索",
    noMatches: "一致なし",
    atOf: "{{at}} / {{total}}",
    atOfMore: "{{at}} / {{total}}+",
    replaced_one: "{{count}} 件置換しました。{{status}}",
    replaced_other: "{{count}} 件置換しました。{{status}}",
    matches: "一致",
    previous: "前の一致",
    next: "次の一致",
    close: "検索を閉じる",
    withKeys: "{{name}}（{{keys}}）",
    matchCase: "大文字と小文字を区別",
    wholeWord: "単語単位",
    regex: "正規表現",
    replace: "置換",
    replaceWith: "置換後の文字列",
    replaceAll: "すべて置換",
  },
} satisfies Messages<typeof en>;
