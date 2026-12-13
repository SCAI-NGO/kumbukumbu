// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "外部から追加",
    titleOne: "{{source}} から追加",
    into: "追加先: {{folder}}",
    source: "追加元",
  },
  zotero: {
    search: "Zotero ライブラリを検索、またはリンク・キー・DOI を貼り付け",
    library: "ライブラリ",
    myLibrary: "マイライブラリ",
    collection: "コレクション",
    allItems: "すべてのアイテム",
    annotated: "注釈付きのみ",
    pdf: "PDF",
    noPdf: "PDF なし",
    annotations_one: "注釈 {{n}} 件",
    annotations_other: "注釈 {{n}} 件",
    direct: "入力どおりに追加します",
    already: "<note>{{path}}</note> に追加済み",
    joins: "<note>{{path}}</note> に追加済み（{{name}} さんが追加）：あなたの注釈がそこに加わります",
    joinsUnnamed: "<note>{{path}}</note> に追加済み：あなたの注釈がそこに加わります",
    private_one: "あなたの注釈のうち {{n}} 件は Zotero で private のタグが付いているため、この共有保管庫には入りません。",
    private_other: "あなたの注釈のうち {{n}} 件は Zotero で private のタグが付いているため、この共有保管庫には入りません。",
    connect: "まず Zotero ライブラリを接続してください：<settings>設定 › Zotero</settings>。接続しなくても、この保管庫の Zotero アイテムはすべて読めます。",
    none: "このライブラリに一致するものはありません。",
    selected: "選択済み",
    add: "アイテムを追加",
    addN_one: "{{n}} 件のアイテムを追加",
    addN_other: "{{n}} 件のアイテムを追加",
    added: "<note>{{path}}</note> として追加しました",
    outcomes: "結果",
    tooMany: "一度に {{max}} 件まで。",
  },
  movesNeedConnection: "接続が必要です：この記事へのリンクはサーバーで更新されます。",
} satisfies Messages<typeof en>;
