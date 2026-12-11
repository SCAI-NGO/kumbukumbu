// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "누가 무엇을 썼는지",
  needsConnection: "‘누가 무엇을 썼는지’를 보려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
  loading: "불러오는 중…",
  empty: "빈 노트예요. 아직 아무도 쓰지 않았어요.",
  sections: "섹션",
  writers: "작성자",
  writersOf: "{{title}} 작성자",
  device: "Obsidian 기기",
  agent: "에이전트",
  legend: {
    firstBy_one: "{{name}}: 섹션 {{n}}개",
    firstBy_other: "{{name}}: 섹션 {{n}}개",
    by: "{{name}}: {{n}}",
    firstBefore_one: "{{day}} 이전: 섹션 {{n}}개",
    firstBefore_other: "{{day}} 이전: 섹션 {{n}}개",
    before: "{{day}} 이전: {{n}}",
  },
  dropped: "작성자가 {{max}}번 넘게 바뀌어서 줄마다 작성자를 기록하는 일이 {{when}}에 새로 시작됐어요. 그 이전의 줄은 그보다 오래된 거예요.",
  since: "Kumbu²는 0.6.0 버전부터 줄마다 작성자를 기록해요. {{when}} 이전의 줄은 노트 기록이 보관하는 기간보다 오래된 거예요.",
  before: "{{when}} 이전",
  andOthers: "{{name}} 외",
  count: {
    before_one: "{{when}} 이전, {{n}}줄",
    before_other: "{{when}} 이전, {{n}}줄",
    by_one: "{{name}}, {{n}}줄, <when></when>",
    by_other: "{{name}}, {{n}}줄, <when></when>",
  },
} satisfies Messages<typeof en>;
