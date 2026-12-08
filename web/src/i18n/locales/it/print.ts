// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Creazione del documento Word…",
    failed: "Non è stato possibile creare il documento Word. Riprova, oppure stampa la nota come PDF.",
  },
} satisfies Messages<typeof en>;
