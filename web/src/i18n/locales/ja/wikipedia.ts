// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "記事を追加",
    search: "Wikipedia を検索、またはリンクを貼り付け",
    languages: "Wikipedia の言語: {{names}}",
    direct: "入力どおりに追加します",
    meanings: "複数の意味: 表示する",
    already: "<note>{{path}}</note> に追加済み",
    add_one: "{{n}} 件の記事を追加",
    add_other: "{{n}} 件の記事を追加",
    added: "<note>{{path}}</note> として追加しました",
    none: "あなたの言語の Wikipedia では見つかりませんでした。",
    into: "追加先: {{folder}}",
    selected: "選択済み",
    outcomes: "結果",
    tooMany: "一度に {{max}} 件まで。",
  },
  languages: {
    title: "Wikipedia の言語",
    lead: "記事は、あなたの言語のうち記事がある最初の言語で表示されます。この選択はすべての端末で有効です。",
    find: "言語を検索",
    chosen: "あなたの言語(順番どおり)",
    others: "ほかの言語",
    up: "{{name}} を上へ",
    down: "{{name}} を下へ",
    limit: "1〜{{max}} 個の言語を選んでください。",
    position: "{{name}}、{{total}} 件中 {{at}} 番目",
  },
} satisfies Messages<typeof en>;
