// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "#{{tag}} のタグが付いたノート",
  },
  rename: {
    action: "#{{tag}} の名前を変更…",
    button: "タグの名前を変更…",
    title: "#{{tag}} の名前を変更",
    inVault: "保管庫 {{vault}} で：本文とフロントマターにあるすべての #{{tag}} と、その下に入れ子になったすべてのタグ。",
    newName: "新しい名前",
    invalid: "タグは文字、数字、_、-、/ からなり、空白を含まず、数字だけではいけません。",
    same: "すでにその名前です。何も変わりません。",
    merges: "#{{tag}} はすでにあります。2 つは 1 つにまとまります。",
    looking: "変更される行を探しています…",
    none: "{{vault}} には #{{tag}} の付いたノートがありません。",
    tags_one: "{{count}} 個のタグ",
    tags_other: "{{count}} 個のタグ",
    found_one: "{{count}} 件のノートで {{tags}}",
    found_other: "{{count}} 件のノートで {{tags}}",
    notes: "変更される行",
    lineBecomes: "{{line}} 行目：「{{before}}」が「{{after}}」になります",
    lineGoes: "{{line}} 行目：「{{before}}」は削除されます。リストにはすでにそのタグがあります",
    leftOut: "そのままにするノート：",
    reason: {
      structural: "保管庫を管理できる人だけがボードを変更できます",
      frontmatter: "フロントマターのタグが安全に変更できない書き方になっています。手で変更してください",
    },
    submit: "名前を変更",
    renamed_one: "{{count}} 件のノートで {{renamed}} の名前を変更しました",
    renamed_other: "{{count}} 件のノートで {{renamed}} の名前を変更しました",
    changedSince: "名前は変更されませんでした。プレビュー後に {{notes}} が変更されています。プレビューをもう一度表示します。",
    expired: "名前は変更されませんでした。プレビューの有効期限が切れたか、すでに使用されています。プレビューをもう一度表示します。",
    failed: "{{error}} プレビューをもう一度表示します。",
  },
} satisfies Messages<typeof en>;
