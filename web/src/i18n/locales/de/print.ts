// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Das Word-Dokument wird erstellt…",
    failed: "Das Word-Dokument konnte nicht erstellt werden. Versuch es noch einmal oder drucke die Notiz als PDF.",
  },
} satisfies Messages<typeof en>;
