// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "문서 추가",
    search: "위키백과 검색 또는 링크 붙여넣기",
    languages: "내 위키백과 언어: {{names}}",
    direct: "입력한 그대로 추가됩니다",
    meanings: "여러 의미: 보기",
    already: "이미 <note>{{path}}</note>에 있음",
    add_one: "문서 {{n}}개 추가",
    add_other: "문서 {{n}}개 추가",
    added: "<note>{{path}}</note>(으)로 추가됨",
    none: "내 언어의 위키백과에서 찾은 것이 없습니다.",
    into: "추가 위치: {{folder}}",
    selected: "선택됨",
    outcomes: "결과",
    tooMany: "한 번에 최대 {{max}}개까지입니다.",
  },
  article: {
    label: "위키백과 문서",
    source: "위키백과",
    language: "표시 언어",
    asOf: "{{date}} 기준",
    licence: "CC BY-SA",
    newer: "위키백과에 더 새로운 판: {{names}}",
    gained: "이제 {{names}}로도 있음",
    update: "업데이트",
    updated: "업데이트했습니다.",
    writeAbout: "이것에 대해 쓰기",
    open: "위키백과에서 열기",
    notEdited: "위키백과 문서는 여기서 편집하지 않습니다.",
    attribution: "출처: 위키백과, “{{title}}”, CC BY-SA 4.0 · <site>원문</site>",
    tooMany: "{{name}}에 대한 노트가 이미 99개 있습니다. 하나의 이름을 바꾼 뒤 다시 시도하세요.",
  },
  languages: {
    title: "위키백과 언어",
    lead: "문서는 내 언어 중 문서가 있는 첫 번째 언어로 표시됩니다. 선택은 모든 기기에 적용됩니다.",
    find: "언어 찾기",
    chosen: "내 언어(순서대로)",
    others: "다른 언어",
    up: "{{name}} 위로",
    down: "{{name}} 아래로",
    limit: "언어를 1~{{max}}개 고르세요.",
    position: "{{name}}, {{total}}개 중 {{at}}번째",
  },
} satisfies Messages<typeof en>;
