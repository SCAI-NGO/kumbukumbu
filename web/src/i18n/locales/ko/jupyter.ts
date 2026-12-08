// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jupyter";

export default {
  openAsNote: "노트로 열기",
  opening: "여는 중…",
  hint: "Jupyter 노트북이에요. 옆에 노트로 열면 여기서 읽고 실행할 수 있어요. 노트북은 그대로 남아요.",
  notJson: "Kumbu²가 읽을 수 있는 노트북 파일이 아니에요.",
  notNotebook: "Jupyter 노트북 파일이 아니에요.",
  version: "nbformat 4보다 오래된 형식의 노트북이에요. 먼저 Jupyter에서 열어 저장해 주세요.",
  tooLarge: "노트로 만들기에는 노트북이 너무 커요. 노트에는 텍스트를 최대 1 MiB까지 담을 수 있어요.",
} satisfies Messages<typeof en>;
