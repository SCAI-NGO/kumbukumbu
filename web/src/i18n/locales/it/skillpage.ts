// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Istantanea del {{when}}",
  download: "Scarica come .zip",
  downloadFailed: "Non è stato possibile scaricare lo .zip; apri di nuovo il link e riprova.",
  scripts: "Questa skill contiene script. Kumbu² non li esegue mai; un harness a cui affidi la skill potrebbe farlo.",
  add: "Aggiungi alle mie skill",
  needsAccount: "Serve un account su questo server.",
  files: "File",
  loading: "Caricamento…",
  none: "Questo link non apre una skill condivisa: il codice è errato oppure la skill non è più condivisa.",
  off: "Su questo server non si possono aprire skill condivise.",
  busy: "Troppi tentativi; aspetta un minuto e riprova.",
  failed: "Non è stato possibile caricare la skill; riprova più tardi.",
} satisfies Messages<typeof en>;
