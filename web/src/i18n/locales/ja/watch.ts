// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "変更をウォッチ",
  title: "ウォッチ中",
  changes_one: "{{n}}件の変更",
  changes_other: "{{n}}件の変更",
  none: "前回見てから新しい変更はありません",
  markAllSeen: "すべて既読にする",
  gone: "削除されたため、ウォッチを終了しました",
  notes: "{{folder}}内の変更されたノート",
} satisfies Messages<typeof en>;
