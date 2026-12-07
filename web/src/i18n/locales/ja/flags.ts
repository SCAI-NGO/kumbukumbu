// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "フラグ",
  none: "フラグなし",
  label: {
    red: "赤",
    green: "緑",
    blue: "青",
    purple: "紫",
    yellow: "黄",
    white: "白",
    done: "完了",
    important: "重要",
  },
  name: {
    red: "赤フラグ",
    green: "緑フラグ",
    blue: "青フラグ",
    purple: "紫フラグ",
    yellow: "黄フラグ",
    white: "白フラグ",
    done: "完了",
    important: "重要",
  },
  chips: {
    label: "フラグで探す",
    any: "すべてのフラグ",
  },
  line: {
    change: "フラグを変更",
  },
  menu: {
    inText: "このフラグはノートのテキストに書かれています（{{tag}}）。そちらで変更してください。",
    readOnly: "このノートは閲覧のみ可能です。",
  },
  tick: {
    question: "カレンダーでも完了にしますか？",
    justFlag: "フラグのみ",
    markDone: "完了にする",
  },
  written: {
    label: "フラグを変更しました",
    removed: "フラグを削除しました",
    ticked: "チェックしました",
    tickedAndDone: "チェックして完了にしました",
    important: "重要にしました",
    flagged: "{{flag}}を付けました",
  },
} satisfies Messages<typeof en>;
