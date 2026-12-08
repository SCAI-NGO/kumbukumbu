// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "{{when}} 기준 스냅샷",
  loading: "불러오는 중…",
  off: "이 서버에서는 게시된 노트를 읽을 수 없어요.",
  busy: "시도 횟수가 너무 많아요. 1분 뒤에 다시 시도해 주세요.",
  failed: "노트를 불러오지 못했어요. 나중에 다시 시도해 주세요.",
  copyFailed: "복사하지 못했어요. 텍스트를 선택해서 직접 복사해 주세요.",
  contents: "목차",
  copyMarkdown: "Markdown으로 복사",
  aiLink: {
    label: "AI용 링크",
    valid: "{{time}}까지 유효해요. 그때까지 이 링크가 있으면 누구나 이 노트를 읽을 수 있어요. AI가 가져가게 하는 링크이니 채팅에 올리지 마세요.",
    none: "링크를 만들지 못했어요. 노트 링크를 다시 열어 주세요.",
    failed: "링크를 만들지 못했어요. 나중에 다시 시도해 주세요.",
  },
  form: {
    label: "게시된 노트 읽기",
    enterCode: "받은 코드를 입력하세요",
    wrong: "이 코드로는 게시된 노트를 열 수 없어요.",
    read: "읽기",
  },
  password: {
    label: "이 노트의 비밀번호",
    enter: "이 노트는 비밀번호가 필요해요. 받은 비밀번호를 입력하세요.",
    wrong: "이 비밀번호로는 노트를 열 수 없어요.",
  },
  diagram: {
    tooLarge: "다이어그램이 너무 커서 여기에 그릴 수 없어요.",
    draw: "다이어그램 그리기",
    drawing: "다이어그램 그리는 중…",
    failed: "이 다이어그램을 그릴 수 없어요: {{reason}}",
    unavailable: "지금은 다이어그램을 그릴 수 없어요.",
    notShown: "이미지를 표시할 수 없어요.",
    hideSource: "소스 숨기기",
    showSource: "소스 보기",
    fit: "화면에 맞추기",
    fullSize: "원래 크기",
    alt: "다이어그램",
    altOfType: "다이어그램 ({{type}})",
  },
} satisfies Messages<typeof en>;
