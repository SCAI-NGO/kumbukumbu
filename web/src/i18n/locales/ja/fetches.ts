// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "取得ログ",
  titleAll: "取得ログ（すべての保管庫）",
  needsConnection: "取得ログには接続が必要です。オンラインに戻ると使えるようになります。",
  period: "期間",
  days_one: "{{n}} 日",
  days_other: "{{n}} 日",
  loading: "読み込み中…",
  none_one: "過去 1 日間に取得はありません。",
  none_other: "過去 {{n}} 日間に取得はありません。",
  summaryCaption: "人・アプリ・ソース別の取得",
  entriesCaption: "取得（新しい順）",
  columns: {
    fetches: "取得数",
    person: "人",
    app: "アプリ",
    source: "ソース",
    last: "最終",
    time: "日時",
    status: "ステータス",
    size: "サイズ",
    target: "取得先",
  },
  older: "以前の取得を表示",
  urlAsIs: "指定どおりの URL",
  noneCell: "なし",
} satisfies Messages<typeof en>;
