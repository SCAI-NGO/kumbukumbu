// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "開いているタブ",
  close: "{{title}} を閉じる",
  place: "タブ",
  next: "次のタブ",
  previous: "前のタブ",
  closeTab: "タブを閉じる",
  closeOthers: "ほかのタブを閉じる",
  closedGone: "「{{title}}」が削除されたため、そのタブを閉じました。",
  closedGoneMany: "ノートが削除されたため、タブを閉じました。",
} satisfies Messages<typeof en>;
