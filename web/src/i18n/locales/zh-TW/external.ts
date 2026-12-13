// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "從來源新增",
    titleOne: "從 {{source}} 新增",
    into: "新增至 {{folder}}",
    source: "來源",
  },
  zotero: {
    search: "搜尋你的 Zotero 文獻庫，或貼上連結、鍵值或 DOI",
    library: "文獻庫",
    myLibrary: "我的文獻庫",
    collection: "收藏集",
    allItems: "所有項目",
    annotated: "只顯示有註記的",
    pdf: "PDF",
    noPdf: "無 PDF",
    annotations_one: "{{n}} 則註記",
    annotations_other: "{{n}} 則註記",
    direct: "依你提供的內容新增",
    already: "已在 <note>{{path}}</note>",
    joins: "已在 <note>{{path}}</note>（由 {{name}} 新增）：你的註記會加入其中",
    joinsUnnamed: "已在 <note>{{path}}</note>：你的註記會加入其中",
    private_one: "你有 {{n}} 則註記在 Zotero 中標為 private：它們不會進入這個共用筆記庫。",
    private_other: "你有 {{n}} 則註記在 Zotero 中標為 private：它們不會進入這個共用筆記庫。",
    connect: "請先連結你的 Zotero 文獻庫：<settings>設定 › Zotero</settings>。不連結也能閱讀這個筆記庫中的每個 Zotero 項目。",
    none: "這個文獻庫中沒有相符的項目。",
    selected: "已選取",
    add: "新增項目",
    addN_one: "新增 {{n}} 個項目",
    addN_other: "新增 {{n}} 個項目",
    added: "已新增為 <note>{{path}}</note>",
    outcomes: "結果",
    tooMany: "一次最多 {{max}} 個。",
  },
  movesNeedConnection: "需要連線：連到它的連結會在伺服器上更新。",
} satisfies Messages<typeof en>;
