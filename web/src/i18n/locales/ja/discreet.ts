// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "そのノートは存在しません（削除された場合はゴミ箱にあります）。",
  minutes_one: "{{count}} 分",
  minutes_other: "{{count}} 分",
  pinHint: "4～6 桁の数字",
  pill: {
    label: "ディスクリート保管庫を表示中",
    discreet: "ディスクリート",
    hide: "ディスクリート保管庫を隠す",
  },
  pinDialog: {
    title: "その他の保管庫",
    pin: "PIN",
    setIn: "PIN は<settings>設定 → アカウント → プライバシー</settings>で設定します。",
    hideAfter: "再び隠すまでの時間",
    never: "隠さない",
  },
  setPin: {
    title: "PIN の設定・変更",
    currentPassword: "現在のパスワード",
    newPin: "新しい PIN",
    newPinAgain: "新しい PIN（確認）",
    differ: "2 つの PIN が一致しません。",
    set: "PIN を設定",
  },
} satisfies Messages<typeof en>;
