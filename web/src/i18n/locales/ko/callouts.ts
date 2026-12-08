// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "확인이 필요해요",
    discovered: "✦ 나를 위한 발견",
    forReference: "참고",
  },
  types: {
    conflict: "동기화 충돌",
    discovery: "발견",
    question: "질문",
    warning: "경고",
    answer: "답변",
    comment: "댓글",
  },
  noTitle: "(제목 없음)",
  rows: {
    conflictMeta: "{{folder}} · 충돌 사본 {{date}}",
    openBoth: "둘 다 열기",
    discoveryMeta: "{{note}} 안 · {{folder}}",
    new: "새로움",
    open: "미해결",
    askItem: "에이전트에게 요청…",
    mentionsYou: "나를 멘션함",
  },
  ask: {
    merge: "충돌 사본 {{path}}을(를) {{original}}에 병합한 다음 사본을 삭제해 주세요.",
    answer: "answer-questions 스킬로 {{path}}의 {{line}}번째 줄에 있는 미해결 질문에 답해 주세요.",
    title: "에이전트에게 요청",
    lead: "함께 일하는 에이전트에 이 내용을 붙여 넣으세요. 에이전트는 Kumbu²를 통해 노트를 읽고 써요.",
    request: "요청",
  },
  page: {
    offline: "콜아웃을 보려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
    loading: "불러오는 중…",
    title: "콜아웃",
    things: "콜아웃",
    empty: "기다리고 있는 일이 없어요.",
    discoveredHint: "노트들이 암시하지만 직접 말하지는 않는 연결",
    openOnly: "미해결만",
    more_one: "표시되지 않은 항목이 {{n}}개 더 있어요.",
    more_other: "표시되지 않은 항목이 {{n}}개 더 있어요.",
    near: "콜아웃처럼 보이지만 ‘>’가 빠진 줄이에요",
    notCallouts: "콜아웃이 아님",
    nearMeta: "{{note}} · {{folder}} · {{line}}번째 줄",
  },
} satisfies Messages<typeof en>;
