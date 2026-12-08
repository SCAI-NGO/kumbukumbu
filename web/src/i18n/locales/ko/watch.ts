// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "변경 사항 지켜보기",
  title: "지켜보는 중",
  changes_one: "변경 {{n}}건",
  changes_other: "변경 {{n}}건",
  none: "마지막으로 본 이후 새로운 변경이 없습니다",
  markAllSeen: "모두 확인함으로 표시",
  gone: "삭제되어 더 이상 지켜보지 않습니다",
  notes: "{{folder}}에서 변경된 노트",
} satisfies Messages<typeof en>;
