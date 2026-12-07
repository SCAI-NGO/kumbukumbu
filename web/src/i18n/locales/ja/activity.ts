// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "自分", others: "他のユーザー", agents: "エージェント" },
  chart: {
    legend: "凡例",
    summary: "{{day}}：{{counts}}",
    count: "{{series}} {{n}}",
    days: "1日あたりの書き込み数。矢印キーで日を移動できます。",
  },
  page: {
    offline: "アクティビティのグラフにはサーバーへの接続が必要です。",
    intro_one: "過去{{n}}日間に、1日あたりに書き込まれたノートとファイルの数です。ノートは、何回保存されたかにかかわらず、ひと続きの書き込みごとに1回と数えます。",
    intro_other: "過去{{n}}日間に、1日あたりに書き込まれたノートとファイルの数です。ノートは、何回保存されたかにかかわらず、ひと続きの書き込みごとに1回と数えます。",
    vaults: "保管庫",
    allVaults: "すべての保管庫",
    quiet: "この期間には書き込みがありません。書き込みは Kumbu² 0.9.0 以降から数えられます。",
  },
} satisfies Messages<typeof en>;
