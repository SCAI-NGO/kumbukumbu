// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "正在開啟你的筆記…",
  },
  passwordPrompt: {
    title: "確認你的密碼",
    text: "你已經有一段時間沒在這台裝置上輸入密碼了。請再輸入一次以繼續。",
    confirm: "確認",
  },
  passwordField: {
    show: "顯示密碼",
    hide: "隱藏密碼",
    policy: "至少 12 個字元，而且不能是最常見的密碼之一。",
    weakest: "使用者名稱加密碼，安全性不如使用通行金鑰的 GitHub 登入；後者之後才會推出。",
  },
  sharedVaults: {
    giveMembers_one: "<b>給成員 7 天時間</b>：它會對成員維持唯讀 7 天，讓他們匯出需要的內容，之後就會刪除。",
    giveMembers_other: "<b>給成員 7 天時間</b>：每個筆記庫都會對成員維持唯讀 7 天，讓他們匯出需要的內容，之後就會刪除。",
    deleteNow_one: "<b>立即為所有人刪除</b>：它會立刻刪除，每位成員都會收到擁有者已刪除它的通知。",
    deleteNow_other: "<b>立即為所有人刪除</b>：每個筆記庫都會立刻刪除，每位成員都會收到擁有者已刪除它的通知。",
  },
  toast: {
    dismiss: "關閉",
  },
  sheet: {
    close: "關閉{{title}}",
  },
  confirmTyped: {
    password: "你的密碼",
    typeWord: "輸入 <word>{{word}}</word> 以確認",
  },
  listFilter: {
    all: "全部",
    status: "狀態",
    showing: "顯示 {{shown}} 個，共 {{total}} 個",
    showAll: "全部顯示",
    noMatch: "沒有相符的{{noun}}。",
  },
  list: {
    search: "搜尋{{things}}",
    filters: "篩選條件",
    noMatch: "沒有符合「{{query}}」的{{things}}。",
    earlier_one: "較早的 {{count}} 個",
    earlier_other: "較早的 {{count}} 個",
    pages: "頁面",
    range: "第 {{from}}–{{to}} 個，共 {{total}} 個",
    previousPage: "上一頁",
    nextPage: "下一頁",
    actions: "動作",
    actionsFor: "{{title}} 的動作",
    removeQuestion: "{{label}}？",
  },
  recoveryKey: {
    lock: "請先儲存復原金鑰",
    file: "Kumbu² 復原金鑰\n\n{{key}}\n\n請把它存放在安全的地方，例如密碼管理工具，不要存在這台裝置上。\n搭配你的使用者名稱，它可以設定新密碼並開啟你的筆記，所以同時擁有兩者的人就能掌控你的帳號。\n它只會顯示這一次：Kumbu² 無法再次顯示。\n",
    lead: "這只會在現在顯示。如果你忘記密碼，這把金鑰是找回筆記的唯一方法：沒有人能幫你重設，連管理員也不行。",
    label: "復原金鑰",
    download: "下載",
    copyAgain: "再次複製",
    copyFailed: "複製失敗。請選取金鑰後手動複製，或直接下載。",
    stored: "我已經把復原金鑰存放在安全的地方，例如密碼管理工具。",
    first: "請先下載或複製金鑰。",
    leaveTitle: "你還沒有儲存復原金鑰",
    leaveText: "沒有它的話，一旦忘記密碼，你的筆記就再也找不回來了。你之後不會再看到這把金鑰。",
  },
  leave: {
    stay: "留下",
    leave: "不儲存直接離開",
  },
  appError: {
    pageTitle: "這個頁面無法載入",
    loadTitle: "無法載入",
    updated: "Kumbu² 可能在這段期間更新了。通常重新載入就能解決。",
    reload: "重新載入",
    openVaults: "開啟筆記庫",
    blockFailed: "無法顯示這個區塊。筆記的其他部分都正常，在寫作模式中可以看到這個區塊的文字。",
  },
} satisfies Messages<typeof en>;
