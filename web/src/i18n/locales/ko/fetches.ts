// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "가져오기 기록",
  titleAll: "가져오기 기록 (모든 보관함)",
  needsConnection: "가져오기 기록을 보려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
  period: "기간",
  days_one: "{{n}}일",
  days_other: "{{n}}일",
  loading: "불러오는 중…",
  none_one: "최근 1일 동안 가져온 내용이 없어요.",
  none_other: "최근 {{n}}일 동안 가져온 내용이 없어요.",
  summaryCaption: "사람, 앱, 출처별 가져오기",
  entriesCaption: "가져오기 (최신순)",
  columns: {
    fetches: "가져오기",
    person: "사람",
    app: "앱",
    source: "출처",
    last: "마지막",
    time: "시간",
    status: "상태",
    size: "크기",
    target: "대상",
  },
  older: "이전 가져오기 보기",
  urlAsIs: "입력한 그대로의 URL",
  noneCell: "없음",
} satisfies Messages<typeof en>;
