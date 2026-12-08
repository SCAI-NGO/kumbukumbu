// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "바로 적용돼요. 이 기기에만 저장돼요.",
  language: {
    title: "언어",
    label: "Kumbu² 표시 언어",
    browser: "브라우저 언어 ({{language}})",
    notes: "노트는 쓴 그대로 보여요. 오류 같은 서버 메시지는 영어로 표시돼요.",
  },
  theme: {
    title: "테마",
    mode: "모드",
    followSystem: "시스템 설정 따르기",
    dark: "다크",
    light: "라이트",
    whichSlot: "고를 테마",
    atNight: "밤",
    byDay: "낮",
    atNightGrid: "밤 테마",
    byDayGrid: "낮 테마",
    darkGrid: "다크 테마",
    lightGrid: "라이트 테마",
  },
  textSize: {
    title: "글자 크기",
    zoom: "인터페이스",
    reader: "읽기 모드",
    write: "쓰기 모드",
    percent: "{{value}}%",
    pixels: "{{value}}px",
    readerSample: "다람쥐 헌 쳇바퀴에 타고파. 여기서 고른 크기로 보여요.",
    writeSample: "## **Markdown**으로 쓰는 쓰기 모드",
    reset: "기본값으로 되돌리기",
  },
} satisfies Messages<typeof en>;
