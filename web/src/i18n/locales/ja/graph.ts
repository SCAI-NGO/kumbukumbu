// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "グラフ",
  close: "グラフを閉じる",
  options: "グラフのオプション",
  depth: "深さ",
  depthOf: "深さ {{depth}}",
  more: "オプション",
  list: "リスト",
  fit: "全体を表示",
  sizeBy: "サイズの基準",
  sizes: { links: "リンク数", backlinks: "バックリンク数", length: "長さ" },
  toggles: { days: "日付ノート", attachments: "添付ファイル", ghosts: "未作成ノート", preview: "プレビュー", suggestions: "候補" },
  needsConnection: "グラフには接続が必要です。オンラインに戻ると使えるようになります。",
  couldNotDraw: "グラフを描画できませんでした。",
  drawing: "グラフを描画中…",
  noLinks: "リンクはまだありません",
  neighbours: "隣接ノート",
  ghostInList: "{{title}}<dim>（ノート未作成）</dim>",
  other: {
    otherVault: "もう一方のペイン：別の保管庫",
    notConnected: "もう一方のペイン：つながりなし",
    farther: "もう一方のペイン：{{n}} ステップより先",
    steps_one: "もう一方のペイン：{{n}} ステップ先",
    steps_other: "もう一方のペイン：{{n}} ステップ先",
  },
  similarity: {
    busy: "類似度は未計測です。サーバーが混み合っています。しばらくしてからもう一度お試しください。",
    preparing: "類似度はまだ計測されていません。セマンティック検索の準備中です",
    notMeasured: "類似度は未計測です",
    notMeasuredBecause: "類似度は未計測です：{{reason}}",
    measured_one: "{{links}} 本のリンクのうち {{measured}} 本の類似度を計測しました",
    measured_other: "{{links}} 本のリンクのうち {{measured}} 本の類似度を計測しました",
  },
  canvas: {
    graphOf: "{{title}} のグラフ",
    ghost: "{{title}}（ノート未作成）",
    node_one: "{{title}}、被リンク {{in}}、発リンク {{out}}",
    node_other: "{{title}}、被リンク {{in}}、発リンク {{out}}",
    query_one: "{{title}}、クエリ、被リンク {{in}}、発リンク {{out}}",
    query_other: "{{title}}、クエリ、被リンク {{in}}、発リンク {{out}}",
    suggested: "リンク候補：{{title}}",
  },
  preview: {
    noNote: "ノート未作成",
    changed: "{{ago}}に変更",
  },
  card: {
    openBeside: "横に開く",
  },
  suggestion: {
    hidden: "非表示：今後は提案されません",
    similar: "意味が似ていますが、リンクされていません",
    addLink: "リンクを追加",
    notRelated: "関係なし",
  },
} satisfies Messages<typeof en>;
