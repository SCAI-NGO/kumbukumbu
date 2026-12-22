// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "我", whatsOn: "近期行程", tasks: "待辦事項", published: "已發布", callouts: "標註區塊", proposals: "代理程式的變更", accessHistory: "存取記錄", activity: "活動", jobs: "背景工作" },
  access: {
    noLongerShared: "已不再與你分享",
    vaults: "筆記庫",
    allVaults: "所有筆記庫",
    titleAll: "存取記錄",
    title: "存取",
    things: "事件",
    empty: "誰加入、離開或變更了 {{vault}} 中的角色，都會顯示在這裡。",
    emptyAll: "誰加入、離開或變更了分享的筆記庫中的角色，都會顯示在這裡。",
  },
} satisfies Messages<typeof en>;
