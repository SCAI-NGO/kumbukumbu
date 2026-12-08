// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "플래그",
  none: "플래그 없음",
  label: {
    red: "빨강",
    green: "초록",
    blue: "파랑",
    purple: "보라",
    yellow: "노랑",
    white: "흰색",
    done: "완료",
    important: "중요",
  },
  name: {
    red: "빨간 플래그",
    green: "초록 플래그",
    blue: "파란 플래그",
    purple: "보라 플래그",
    yellow: "노란 플래그",
    white: "흰 플래그",
    done: "완료",
    important: "중요",
  },
  chips: {
    label: "플래그로 찾기",
    any: "모든 플래그",
  },
  line: {
    change: "플래그 바꾸기",
  },
  menu: {
    inText: "이 플래그는 노트 본문({{tag}})에 쓰여 있어요. 본문에서 바꿔 주세요.",
    readOnly: "이 노트는 읽기만 할 수 있어요.",
  },
  tick: {
    question: "캘린더에서도 완료로 표시할까요?",
    justFlag: "플래그만",
    markDone: "완료로 표시",
  },
  written: {
    label: "플래그를 바꿨어요",
    removed: "플래그를 없앴어요",
    ticked: "체크했어요",
    tickedAndDone: "체크하고 완료로 표시했어요",
    important: "중요로 표시했어요",
    flagged: "{{flag}}를 달았어요",
  },
} satisfies Messages<typeof en>;
