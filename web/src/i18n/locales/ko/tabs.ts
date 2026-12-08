// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "열린 탭",
  close: "{{title}} 닫기",
  place: "탭",
  next: "다음 탭",
  previous: "이전 탭",
  closeTab: "탭 닫기",
  closeOthers: "다른 탭 닫기",
  closedGone: "‘{{title}}’ 노트가 삭제되어 탭을 닫았어요.",
  closedGoneMany: "노트가 삭제되어 탭을 닫았어요.",
} satisfies Messages<typeof en>;
