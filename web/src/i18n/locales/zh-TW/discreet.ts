// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "沒有這則筆記（如果已被移除，它會在垃圾桶裡）。",
  minutes_one: "{{count}} 分鐘",
  minutes_other: "{{count}} 分鐘",
  pinHint: "4 到 6 位數字",
  pill: {
    label: "正在顯示隱密筆記庫",
    discreet: "隱密",
    hide: "隱藏隱密筆記庫",
  },
  pinDialog: {
    title: "更多筆記庫",
    pin: "PIN 碼",
    setIn: "PIN 碼可以在<settings>設定 → 帳號 → 隱私權</settings>中設定。",
    hideAfter: "多久後再次隱藏",
    never: "永不",
  },
  setPin: {
    title: "設定或變更 PIN 碼",
    currentPassword: "目前的密碼",
    newPin: "新的 PIN 碼",
    newPinAgain: "再次輸入新的 PIN 碼",
    differ: "兩次輸入的 PIN 碼不一致。",
    set: "設定 PIN 碼",
  },
} satisfies Messages<typeof en>;
