// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "這個動作需要你的密碼，所以沒有執行任何操作。",
    unreachable: "目前無法連上伺服器，請稍後再試。",
    unexpected: "發生錯誤，請再試一次。",
    server: "伺服器發生錯誤，請稍後再試。",
    fault: "伺服器發生錯誤（錯誤代碼 {{fault}}）。請再試一次；如果一直發生，請把這個錯誤代碼告訴你的管理員。",
  },
  storage: {
    free: "清空垃圾桶，或向你的管理員申請更多空間。",
    freeWithArchive: "清空垃圾桶或封存區，或向你的管理員申請更多空間。",
    full: "你的儲存空間已滿。{{free}}",
    fullOf: "你的儲存空間已滿（{{limit}}）。{{free}}",
  },
  writer: {
    you: "你",
    device: "你在 Obsidian 中（{{device}}）",
    agent: "代理程式 {{writer}}",
    agentOfAnother: "其他使用者的代理程式",
    agentOfFormer: "前成員的代理程式",
  },
  counts: {
    changed_one: "{{count}} 個已變更",
    changed_other: "{{count}} 個已變更",
    added_one: "{{count}} 個已新增",
    added_other: "{{count}} 個已新增",
    renamed_one: "{{count}} 個已重新命名",
    renamed_other: "{{count}} 個已重新命名",
    deleted_one: "{{count}} 個已刪除",
    deleted_other: "{{count}} 個已刪除",
    restored_one: "{{count}} 個已還原",
    restored_other: "{{count}} 個已還原",
    folders_one: "{{count}} 個資料夾",
    folders_other: "{{count}} 個資料夾",
  },
  publications: {
    changed: "筆記庫中有內容變更了：請重新檢查清單。",
  },
  refusal: {
    closing: "{{vault}} 為唯讀：它的擁有者已刪除帳號，筆記庫即將關閉。",
    ownerInactive: "{{vault}} 的擁有者帳號已停用，在這段期間為唯讀。",
    readOnly: "你只能閱讀 {{vault}}。",
    structural: "只有能維護 {{vault}} 的人才能變更它看板上的欄。",
    protected: "{{name}} 為唯讀。",
  },
  protection: {
    readOnly: "唯讀",
    byYou: "唯讀，由你設定",
    byOwner: "唯讀，由擁有者設定",
    vaultByYou: "{{vault}} 為唯讀，由你設定",
    vaultByOwner: "{{vault}} 為唯讀，由擁有者設定",
    marked: "已標為唯讀",
    cleared: "已取消唯讀",
    notForAi: {
      label: "不供 AI 使用",
      byYou: "不供 AI 使用，由你設定：對你的代理程式隱藏",
      byYouAll: "不供 AI 使用，由你設定：對所有代理程式隱藏",
      byOwner: "不供 AI 使用，由擁有者設定：對所有代理程式隱藏",
      hint: "對代理程式隱藏：它們看不到也改不了",
      marked: "已對代理程式隱藏",
      cleared: "代理程式又看得到了",
    },
  },
  owner: {
    gone: "擁有者",
  },
  duplicate: {
    tooMany: "{{name}} 已經有 99 個副本了；請將其中一個重新命名後再試。",
  },
} satisfies Messages<typeof en>;
