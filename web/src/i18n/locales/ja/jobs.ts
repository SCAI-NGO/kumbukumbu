// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "セマンティック検索",
    pdfText: "PDF の読み取り",
    driveIndex: "ドライブの索引化",
    reEncryption: "再暗号化",
    pdfNotes: "PDF をノートに変換",
    other: "バックグラウンド処理",
  },
  section: {
    needs: "対応が必要",
    running: "実行中",
    waiting: "待機中",
    paused: "一時停止中",
  },
  reason: {
    failed: "索引化できなかったファイル：{{n}} 件。単語でのみ検索されます。",
    budget: "今月のセマンティック検索の予算を使い切りました。{{date}} に自動で再開します。それまで、まだ索引化されていないものは単語で検索されます。",
    rate: "このサーバーは毎分のトークン数を制限しているため、ゆっくり進んでいます。",
    providerDown: "埋め込みモデルまたはそのプロバイダーが応答しません。応答があれば自動で再開します。",
    modelPreparing: "埋め込みモデルを読み込んでいます。自動で始まります。",
    sidecarDown: "PDF リーダーが応答しません。応答があれば自動で再開します。",
    nextCheck: "15 分以内に行われるドライブの次回確認で再開します。",
    retry: "前回の試行は失敗しました。サーバーが自動で再試行します。",
    unauthorised: "ドライブのサーバーがパスワードを拒否したため、このドライブは確認されていません。",
    outOfSpace: "ストレージがいっぱいのため、このドライブの残りは索引化されません。",
    turn: "順番を待っています。",
  },
  page: {
    intro: "サーバーがあなたの保管庫のために続けている処理です。ここを離れても処理は続きます。",
    offline: "オフラインでは、サーバーの処理状況を確認できません。",
    emptyTitle: "実行中の処理はありません",
    empty: "ノートと PDF はすべて索引化されています。",
    left: "残り {{n}} 件",
    of: "{{total}} 件中 {{done}} 件",
    pages: "{{total}} ページ中 {{done}} ページ",
    showQueue: "キューを表示",
    showFailed: "対象を表示",
    hide: "ファイルを隠す",
    now: "処理中",
    more: "ほか {{n}} 件",
    queueEmpty: "キューは空です。",
    retry: "再試行",
    driveSettings: "ドライブの設定を開く",
    review: "下書きを確認",
    openNote: "ノートを開く",
  },
  side: {
    working: "バックグラウンドで処理中",
    needs_one: "対応が必要なバックグラウンド処理 {{n}} 件",
    needs_other: "対応が必要なバックグラウンド処理 {{n}} 件",
  },
} satisfies Messages<typeof en>;
