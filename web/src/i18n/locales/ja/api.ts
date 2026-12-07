// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "パスワードが必要なため、何も実行されませんでした。",
    unreachable: "現在サーバーに接続できません。しばらくしてからもう一度お試しください。",
    unexpected: "問題が発生しました。もう一度お試しください。",
    server: "サーバーで問題が発生しました。少し待ってからもう一度お試しください。",
    fault: "サーバーで問題が発生しました（エラー {{fault}}）。もう一度お試しください。繰り返し発生する場合は、このエラー番号を管理者に伝えてください。",
  },
  storage: {
    free: "ゴミ箱を空にするか、管理者に容量の追加を依頼してください。",
    freeWithArchive: "ゴミ箱またはアーカイブを空にするか、管理者に容量の追加を依頼してください。",
    full: "ストレージがいっぱいです。{{free}}",
    fullOf: "ストレージがいっぱいです（{{limit}}）。{{free}}",
  },
  writer: {
    you: "あなた",
    device: "Obsidian のあなた（{{device}}）",
    agent: "エージェント {{writer}}",
    agentOfAnother: "他のユーザーのエージェント",
    agentOfFormer: "元メンバーのエージェント",
  },
  counts: {
    changed_one: "{{count}} 件変更",
    changed_other: "{{count}} 件変更",
    added_one: "{{count}} 件追加",
    added_other: "{{count}} 件追加",
    renamed_one: "{{count}} 件名前変更",
    renamed_other: "{{count}} 件名前変更",
    deleted_one: "{{count}} 件削除",
    deleted_other: "{{count}} 件削除",
    restored_one: "{{count}} 件復元",
    restored_other: "{{count}} 件復元",
    folders_one: "{{count}} 個のフォルダー",
    folders_other: "{{count}} 個のフォルダー",
  },
  publications: {
    changed: "保管庫の内容が変更されました。一覧をもう一度確認してください。",
  },
  refusal: {
    closing: "{{vault}} は読み取り専用です。オーナーがアカウントを削除したため、閉鎖されます。",
    ownerInactive: "オーナーのアカウントが無効化されている間、{{vault}} は読み取り専用です。",
    readOnly: "{{vault}} は閲覧のみ可能です。",
    structural: "ボードの列を変更できるのは、{{vault}} を管理できるユーザーだけです。",
  },
  owner: {
    gone: "オーナー",
  },
  duplicate: {
    tooMany: "{{name}} のコピーはすでに 99 個あります。いずれかの名前を変更してから、もう一度お試しください。",
  },
} satisfies Messages<typeof en>;
