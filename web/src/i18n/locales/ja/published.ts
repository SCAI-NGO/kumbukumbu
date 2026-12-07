// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "公開済み",
  things: "公開済みノート",
  lead: "リンクを知っている人なら誰でも読める、保管庫内のノートです。コピーを作成した時点の内容で表示されます。",
  off: "このサーバーでは公開がオフになっているため、再びオンになるまでリンクからは何も読めません。公開の取り消しは引き続き行えます。",
  empty: "公開したノートが、リンクとともにここに表示されます。",
  copyFailed: "リンクをコピーできませんでした。",
  snapshot: "スナップショット {{when}}",
  linked_one: "リンクされたノート {{n}} 件",
  linked_other: "リンクされたノート {{n}} 件",
  by: "公開者「{{name}}」",
  openNote: "ノートを開く",
  openPublic: "公開ページを開く",
  compare: "コピーと比較",
  unpublish: "公開を取り消す…",
  changed: "変更あり",
  updateCopy: "コピーを更新",
  copyLink: "リンクをコピー",
  autoOn: "自動で更新",
  autoTurnOn: "自動で更新する",
  autoOff: "自動更新をやめる",
} satisfies Messages<typeof en>;
