// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "対応が必要",
    discovered: "✦ あなたへの発見",
    forReference: "参考",
  },
  types: {
    conflict: "同期の競合",
    discovery: "発見",
    question: "質問",
    warning: "警告",
    answer: "回答",
    comment: "コメント",
  },
  noTitle: "（タイトルなし）",
  rows: {
    conflictMeta: "{{folder}} · 競合コピー {{date}}",
    openBoth: "両方を開く",
    discoveryMeta: "{{note}} 内 · {{folder}}",
    new: "新規",
    open: "未解決",
    askItem: "エージェントに依頼…",
    mentionsYou: "あなたへのメンション",
  },
  ask: {
    merge: "競合コピー {{path}} を {{original}} にマージしてから、コピーを削除してください。",
    answer: "answer-questions スキルを使って、{{path}} の {{line}} 行目にある未解決の質問に答えてください。",
    title: "エージェントに依頼",
    lead: "これを普段使っているエージェントに貼り付けてください。エージェントは Kumbu² を通じてノートを読み書きします。",
    request: "依頼内容",
  },
  page: {
    offline: "コールアウトには接続が必要です。オンラインに戻ると表示されます。",
    loading: "読み込み中…",
    title: "コールアウト",
    things: "コールアウト",
    empty: "対応待ちのものはありません。",
    discoveredHint: "ノートが示唆しながらも明記していないつながり",
    openOnly: "未解決のみ",
    more_one: "ほかに {{n}} 件あります（非表示）。",
    more_other: "ほかに {{n}} 件あります（非表示）。",
    near: "これらの行はコールアウトに似ていますが、「>」がありません",
    notCallouts: "コールアウトではないもの",
    nearMeta: "{{note}} · {{folder}} · {{line}} 行目",
  },
} satisfies Messages<typeof en>;
