// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "콘솔",
  needsConnection: "콘솔을 쓰려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
  welcome: "Kumbu² 콘솔이에요. bash가 아니고 읽기 전용이에요. help를 입력하면 명령어 목록이, help <command>를 입력하면 자세한 설명이 나와요.",
  output: "콘솔 출력",
  suggestions: "제안",
  commandLine: "명령줄",
  command: "명령어",
  imageFrom: "{{command}}의 이미지",
  error: "오류:",
  hiddenAgain: "(다시 숨겨진 노트)",
  loading: "불러오는 중…",
  scheme: "콘솔 색 구성",
  schemeIs: "콘솔 색 구성: {{scheme}}",
  schemes: { plain: "기본", green: "초록", amber: "호박색" },
} satisfies Messages<typeof en>;
