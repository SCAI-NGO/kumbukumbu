// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Създаване на документа Word…",
    failed: "Документът Word не можа да бъде създаден. Опитайте отново или отпечатайте бележката като PDF.",
  },
} satisfies Messages<typeof en>;
