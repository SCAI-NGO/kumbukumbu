// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "自分", whatsOn: "予定", tasks: "タスク", published: "公開済み", callouts: "コールアウト", proposals: "エージェントの変更", accessHistory: "アクセス履歴", activity: "アクティビティ", jobs: "バックグラウンド処理" },
  access: {
    noLongerShared: "共有が解除されました",
    vaults: "保管庫",
    allVaults: "すべての保管庫",
    titleAll: "アクセス履歴",
    title: "アクセス",
    things: "イベント",
    empty: "{{vault}} への参加、退出、役割の変更がここに表示されます。",
    emptyAll: "共有保管庫への参加、退出、役割の変更がここに表示されます。",
  },
} satisfies Messages<typeof en>;
