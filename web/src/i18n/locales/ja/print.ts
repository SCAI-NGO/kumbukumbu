// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Word 文書を作成しています…",
    failed: "Word 文書を作成できませんでした。もう一度試すか、ノートを PDF として印刷してください。",
  },
} satisfies Messages<typeof en>;
