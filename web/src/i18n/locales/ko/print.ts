// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Word 문서를 만드는 중…",
    failed: "Word 문서를 만들지 못했습니다. 다시 시도하거나 노트를 PDF로 인쇄하세요.",
  },
} satisfies Messages<typeof en>;
