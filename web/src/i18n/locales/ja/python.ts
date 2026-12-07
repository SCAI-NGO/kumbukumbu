// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python を停止しました。変数は消去されています。",
    unavailable: {
      off: "ここでは Python を使えません。このサーバーで無効になっています。",
      browser: "ここでは Python を使えません。このブラウザーでは実行できません。",
    },
    unavailableBecause: "ここでは Python を使えません：{{reason}}",
    failed: "失敗",
    failedWith: "失敗：{{name}}",
    running: "実行中",
    waiting: "待機中",
    loading: "Python を読み込み中…",
    stoppedShort: "停止",
    finished: "{{seconds}} 秒で完了",
    stop: "停止",
    run: "実行",
    restart: "再起動",
    preview: "<strong>プレビュー版。</strong>Python はブラウザー内で実行されます。<feedback>ご要望をお聞かせください</feedback>",
    waitingBefore: "前のブロックを待っています…",
    loadingOnce: "Python を読み込み中（30 MB、初回のみ）…",
    runningFor: "実行中… {{seconds}} 秒",
    took: "{{seconds}} 秒",
  },
  block: {
    label: "Python ブロック {{number}}",
    keepFailed: "出力を保持できませんでした。もう一度お試しください。",
    keep: "出力を保持",
    clear: "クリア",
    kept: "出力をブロックの下に保持しました。",
    conflict: "別の場所で変更されました。新しいバージョンを表示しています。もう一度タップしてください。",
    code: "コード",
    ran: "{{time}} に実行",
    keptOutput: "保持した出力",
    keptRan: "{{time}} に実行",
  },
  output: {
    label: "ブロックの出力",
    caption_one: "ブロックの表 {{number}}（{{n}} 行）",
    caption_other: "ブロックの表 {{number}}（{{n}} 行）",
    showingRows: "{{totalRows}} 行中 {{rows}} 行を表示",
    showingColumns: "{{totalColumns}} 列中 {{columns}} 列を表示",
    showingBoth: "{{totalRows}} 行中 {{rows}} 行、{{totalColumns}} 列中 {{columns}} 列を表示",
  },
  editor: {
    label: "Python コード",
  },
} satisfies Messages<typeof en>;
