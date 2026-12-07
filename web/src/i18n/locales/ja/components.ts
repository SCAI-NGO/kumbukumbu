// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "ノートを開いています…",
  },
  passwordPrompt: {
    title: "パスワードの確認",
    text: "この端末で最後にパスワードを入力してから時間が経っています。続けるには、もう一度入力してください。",
    confirm: "確認",
  },
  passwordField: {
    show: "パスワードを表示",
    hide: "パスワードを隠す",
    policy: "12 文字以上で、よく使われるパスワードでないもの。",
    weakest: "ユーザー名とパスワードは、パスキーを使った GitHub よりも安全性が低くなります。それらは今後対応予定です。",
  },
  sharedVaults: {
    giveMembers_one: "<b>メンバーに 7 日間の猶予を与える</b>：メンバーが必要なものをエクスポートできるよう、7 日間は読み取り専用で残り、その後削除されます。",
    giveMembers_other: "<b>メンバーに 7 日間の猶予を与える</b>：メンバーが必要なものをエクスポートできるよう、それぞれ 7 日間は読み取り専用で残り、その後削除されます。",
    deleteNow_one: "<b>今すぐ全員から削除する</b>：すぐに削除され、各メンバーにはオーナーが削除したことが通知されます。",
    deleteNow_other: "<b>今すぐ全員から削除する</b>：それぞれすぐに削除され、各メンバーにはオーナーが削除したことが通知されます。",
  },
  toast: {
    dismiss: "閉じる",
  },
  sheet: {
    close: "{{title}}を閉じる",
  },
  confirmTyped: {
    password: "パスワード",
    typeWord: "確認のため <word>{{word}}</word> と入力してください",
  },
  listFilter: {
    all: "すべて",
    status: "状態",
    showing: "{{total}} 件中 {{shown}} 件を表示",
    showAll: "すべて表示",
    noMatch: "一致する{{noun}}はありません。",
  },
  list: {
    search: "{{things}}を検索",
    filters: "フィルター",
    noMatch: "「{{query}}」に一致する{{things}}はありません。",
    earlier_one: "以前の {{count}} 件",
    earlier_other: "以前の {{count}} 件",
    pages: "ページ",
    range: "{{total}} 件中 {{from}}–{{to}}",
    previousPage: "前のページ",
    nextPage: "次のページ",
    actions: "操作",
    actionsFor: "{{title}}の操作",
    removeQuestion: "{{label}}？",
  },
  recoveryKey: {
    lock: "先に復元キーを保存してください",
    file: "Kumbu² 復元キー\n\n{{key}}\n\nパスワードマネージャーなど安全な場所に保管し、この端末には保存しないでください。\nユーザー名と組み合わせると新しいパスワードを設定してノートを開けるため、両方を持つ人はあなたのアカウントを使えます。\nこのキーは一度しか表示されません。Kumbu² で再表示することはできません。\n",
    lead: "これは今だけ表示されます。パスワードを忘れた場合、ノートに戻る方法はこのキーだけです。管理者を含め、誰もリセットできません。",
    label: "復元キー",
    download: "ダウンロード",
    copyAgain: "もう一度コピー",
    copyFailed: "コピーできませんでした。キーを選択して手動でコピーするか、ダウンロードしてください。",
    stored: "パスワードマネージャーなど安全な場所に復元キーを保管しました。",
    first: "先にキーをダウンロードまたはコピーしてください。",
    leaveTitle: "復元キーを保存していません",
    leaveText: "キーがないと、パスワードを忘れたときにノートを失います。このキーは二度と表示されません。",
  },
  leave: {
    stay: "このページに留まる",
    leave: "保存せずに移動",
  },
  appError: {
    pageTitle: "このページを読み込めませんでした",
    loadTitle: "読み込めませんでした",
    updated: "その間に Kumbu² が更新された可能性があります。再読み込みすると、たいてい解決します。",
    reload: "再読み込み",
    openVaults: "保管庫を開く",
    blockFailed: "このブロックを表示できませんでした。ノートの他の部分は問題ありません。編集モードではブロックのテキストを確認できます。",
  },
} satisfies Messages<typeof en>;
