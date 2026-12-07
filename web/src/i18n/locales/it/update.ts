// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² non è riuscito a caricare la versione {{version}}. Ricarica la pagina o chiedi al tuo amministratore.",
    dismiss: "Ignora",
    label: "Aggiornamento",
    available: "È disponibile Kumbu² {{version}}",
    update: "Aggiorna",
    updatedLabel: "Aggiornato",
    updated: "Aggiornato alla {{version}}",
  },
  installHint: { label: "Installa Kumbu² come app", how: "Come", notNow: "Non ora" },
} satisfies Messages<typeof en>;
