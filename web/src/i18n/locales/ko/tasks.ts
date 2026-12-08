// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "할 일",
    things: "할 일",
    loading: "할 일을 읽는 중…",
    needsConnection: "할 일은 서버에서 읽습니다. 다시 온라인이 되면 표시됩니다.",
    empty: "열린 할 일이 없습니다. 노트의 “- [ ] 은행에 전화하기” 같은 줄이 모두 여기에 나타납니다.",
    emptyVault: "{{vault}}에 열린 할 일이 없습니다.",
    vaults: "보관함",
    allVaults: "모든 보관함",
    noDate_one: "날짜 없음 · {{count}}",
    noDate_other: "날짜 없음 · {{count}}",
    ticked: "완료: {{title}}",
  },
  groups: { overdue: "기한 지남", today: "오늘", week: "앞으로 7일", later: "그 이후", noDate: "날짜 없음" },
  meta: {
    due: "마감 {{day}}",
    scheduled: "예정 {{day}}",
    starts: "시작 {{day}}",
    repeats: "반복: {{rule}}",
    priority: { highest: "최우선", high: "우선순위 높음", medium: "우선순위 보통", low: "우선순위 낮음", lowest: "우선순위 최하" },
  },
  day: { label: "할 일" },
  whatsOn: { title: "할 일", all: "모든 할 일" },
} satisfies Messages<typeof en>;
