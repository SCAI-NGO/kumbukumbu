// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "나", others: "다른 사람", agents: "에이전트" },
  chart: {
    legend: "범례",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "하루 동안 쓴 횟수예요. 화살표 키로 날짜를 이동할 수 있어요.",
  },
  page: {
    offline: "활동 차트를 보려면 서버 연결이 필요해요.",
    intro_one: "최근 {{n}}일 동안 하루에 쓴 노트와 파일 수예요. 노트는 몇 번 저장했든 이어서 쓴 구간마다 한 번으로 세요.",
    intro_other: "최근 {{n}}일 동안 하루에 쓴 노트와 파일 수예요. 노트는 몇 번 저장했든 이어서 쓴 구간마다 한 번으로 세요.",
    vaults: "보관함",
    allVaults: "모든 보관함",
    quiet: "이 기간에는 쓴 내용이 없어요. 쓰기 기록은 Kumbu² 0.9.0부터 집계돼요.",
  },
} satisfies Messages<typeof en>;
