// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "正在製作 Word 文件…",
    failed: "無法製作 Word 文件。請再試一次，或將筆記列印為 PDF。",
  },
} satisfies Messages<typeof en>;
