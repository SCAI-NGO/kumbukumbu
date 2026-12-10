// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "驗證器 App 上的驗證碼",
    signInLabel: "驗證器 App 上的驗證碼或復原碼",
    hint: "六位數字，來自 Bitwarden、Aegis、2FAS 或類似的 App。",
  },
  stepUp: {
    usePassword: "改用密碼",
    useCode: "改用驗證碼",
  },
  signIn: {
    lead: "你的帳號已啟用兩步驟登入。請輸入驗證器 App 現在顯示的驗證碼。",
    submit: "登入",
    back: "返回",
    removed: "管理員已於 {{date}} 移除你的兩步驟登入。請在「設定 › 帳號」中重新設定。",
  },
  forgot: {
    lead: "你的帳號已啟用兩步驟登入：請輸入驗證器 App 上的驗證碼或一組復原碼。",
  },
  row: {
    title: "兩步驟登入",
    off: "關閉。開啟後，登入時也會要求輸入驗證器 App 上的驗證碼。",
    on: "自 {{date}} 起開啟。剩餘復原碼：{{left}} 組。",
    setUp: "設定…",
    newCodes: "新的復原碼…",
    turnOff: "關閉…",
  },
  setup: {
    title: "設定兩步驟登入",
    scan: "用你的驗證器 App（Bitwarden、Aegis、2FAS、Google Authenticator、1Password）掃描這個條碼。",
    qr: "用驗證器 App 掃描的 QR 碼",
    manual: "或在 App 中輸入這組金鑰",
    copyKey: "複製金鑰",
    confirm: "輸入 App 現在顯示的驗證碼，確認一切正常。",
    turnOn: "開啟",
    busy: "準備中…",
  },
  codes: {
    title: "你的復原碼",
    lead: "如果手機遺失，每組復原碼可代替驗證器 App 登入一次。請存放在密碼管理器中或列印出來。它們只會在現在顯示。",
    label: "復原碼",
    download: "下載",
    file: "Kumbu² 兩步驟登入的復原碼。每組只能使用一次。\n\n{{codes}}\n",
    stored: "我已保存這些復原碼",
    first: "請先下載或複製。",
    lock: "請先保存復原碼",
    leaveTitle: "你還沒有保存復原碼",
    leaveText: "沒有復原碼的話，手機遺失後你將無法登入，直到管理員協助你。這些復原碼不會再顯示。",
  },
  newCodes: {
    title: "新的復原碼",
    text: "舊的復原碼將失效，並顯示十組新的復原碼，只顯示一次。",
    make: "產生新的復原碼",
  },
  turnOff: {
    title: "要關閉兩步驟登入嗎？",
    text: "登入時只會要求輸入密碼。你的復原碼將失效。",
    action: "關閉",
  },
  required: {
    title: "設定兩步驟登入",
    lead: "這台伺服器要求每個人登入時也要輸入驗證器 App 上的驗證碼。請先設定才能繼續。",
    start: "立即設定",
    signOut: "登出",
    signOutFailed: "登出失敗，請再試一次。",
  },
  admin: {
    column: "兩步驟",
    on: "兩步驟登入已開啟",
    remove: "移除兩步驟登入…",
    removePrimary: "只有主要管理員本人能在設定中關閉自己的兩步驟登入。",
    removeTitle: "要移除 {{name}} 的兩步驟登入嗎？",
    removeText: "適用於手機遺失且沒有剩餘復原碼的情況。{{name}} 之後只需密碼即可登入，並會在下次登入時收到通知。",
    removeAction: "移除",
  },
} satisfies Messages<typeof en>;
