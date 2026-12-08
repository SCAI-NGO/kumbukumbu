// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "그래프",
  close: "그래프 닫기",
  options: "그래프 옵션",
  depth: "깊이",
  depthOf: "깊이 {{depth}}",
  more: "옵션",
  list: "목록",
  fit: "화면에 맞추기",
  sizeBy: "크기 기준",
  sizes: { links: "링크", backlinks: "백링크", length: "길이" },
  toggles: { days: "데일리 노트", attachments: "첨부 파일", ghosts: "아직 없는 노트", preview: "미리 보기", suggestions: "추천" },
  needsConnection: "그래프를 보려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
  couldNotDraw: "그래프를 그리지 못했어요.",
  drawing: "그래프 그리는 중…",
  noLinks: "아직 링크가 없어요",
  neighbours: "이웃 노트",
  ghostInList: "{{title}}<dim>, 아직 노트 없음</dim>",
  other: {
    otherVault: "다른 창: 다른 보관함에 있음",
    notConnected: "다른 창: 연결되지 않음",
    farther: "다른 창: {{n}}단계보다 멀리 있음",
    steps_one: "다른 창: {{n}}단계 떨어져 있음",
    steps_other: "다른 창: {{n}}단계 떨어져 있음",
  },
  similarity: {
    busy: "유사도를 측정하지 못했어요. 서버가 바빠요. 잠시 후 다시 시도해 주세요.",
    preparing: "아직 유사도를 측정하지 않았어요. 의미 검색을 준비하는 중이에요",
    notMeasured: "유사도 측정 안 됨",
    notMeasuredBecause: "유사도 측정 안 됨: {{reason}}",
    measured_one: "링크 {{links}}개 중 {{measured}}개의 유사도를 측정했어요",
    measured_other: "링크 {{links}}개 중 {{measured}}개의 유사도를 측정했어요",
  },
  canvas: {
    graphOf: "{{title}} 그래프",
    ghost: "{{title}}, 아직 노트 없음",
    node_one: "{{title}}, 들어오는 링크 {{in}}개, 나가는 링크 {{out}}개",
    node_other: "{{title}}, 들어오는 링크 {{in}}개, 나가는 링크 {{out}}개",
    query_one: "{{title}}, 쿼리, 들어오는 링크 {{in}}개, 나가는 링크 {{out}}개",
    query_other: "{{title}}, 쿼리, 들어오는 링크 {{in}}개, 나가는 링크 {{out}}개",
    suggested: "추천 링크: {{title}}",
  },
  preview: {
    noNote: "아직 노트 없음",
    changed: "{{ago}} 변경됨",
  },
  card: {
    openBeside: "옆에 열기",
  },
  suggestion: {
    hidden: "숨김: 다시 추천하지 않아요",
    similar: "의미는 비슷하지만 링크되지 않음",
    addLink: "링크 추가",
    notRelated: "관련 없음",
  },
} satisfies Messages<typeof en>;
