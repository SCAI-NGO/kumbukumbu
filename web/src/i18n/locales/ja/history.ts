// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "履歴 · {{vault}}",
  needsConnection: "履歴には接続が必要です。オンラインに戻ると使えるようになります。",
  tabs: {
    changes: "変更",
    activity: "アクティビティ",
    checkpoints: "チェックポイント",
    trash: "ゴミ箱",
    access: "アクセス",
    fetchLog: "取得ログ",
  },
  changes: {
    loading: "読み込み中…",
    things: "変更",
    empty: "最近ここで変更はありません。",
  },
  trash: {
    files_one: "{{n}} 個のファイル",
    files_other: "{{n}} 個のファイル",
    removed: "{{ago}}に {{by}} が削除",
    goneForGood: "{{ago}}に完全に削除",
    restore: "復元",
    deleteOne: "{{name}} を完全に削除…",
    lead_one: "{{n}} 日間保管され、その後完全に削除されます。復元すると元の場所に戻ります。",
    lead_other: "{{n}} 日間保管され、その後完全に削除されます。復元すると元の場所に戻ります。",
    restored: "復元しました",
    restoredTo: "<name>{{name}}</name> を {{place}} に復元しました。",
    loading: "ゴミ箱を読み込み中…",
    things: "削除したファイル",
    empty: "ゴミ箱は空です。",
    emptyButton: "ゴミ箱を空にする…",
    deleteQuestion: "{{name}} を完全に削除しますか？",
    emptyQuestion: "{{vault}} のゴミ箱を空にしますか？",
    deleteText: "ゴミ箱の保管期間を待たずに、今すぐ完全に削除されます。履歴も一緒に削除されます。この操作は元に戻せません。",
    emptyText_one: "ゴミ箱の {{n}} 件の項目が今すぐ完全に削除され、履歴も一緒に削除されます。この操作は元に戻せません。",
    emptyText_other: "ゴミ箱の {{n}} 件の項目がすべて今すぐ完全に削除され、履歴も一緒に削除されます。この操作は元に戻せません。",
    deletePermanently: "完全に削除",
    emptyAction: "ゴミ箱を空にする",
  },
} satisfies Messages<typeof en>;
