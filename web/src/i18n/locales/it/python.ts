// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python è stato fermato: le variabili sono perse.",
    unavailable: {
      off: "Python non è disponibile qui: è disattivato su questo server.",
      browser: "Python non è disponibile qui: questo browser non può eseguirlo.",
    },
    unavailableBecause: "Python non è disponibile qui: {{reason}}",
    failed: "Non riuscito",
    failedWith: "Non riuscito: {{name}}",
    running: "In esecuzione",
    waiting: "In attesa",
    loading: "Caricamento di Python…",
    stoppedShort: "Fermato",
    finished: "Terminato in {{seconds}} s",
    stop: "Ferma",
    run: "Esegui",
    restart: "Riavvia",
    preview: "<strong>Anteprima.</strong> Python gira nel tuo browser. <feedback>Dicci di cosa hai bisogno</feedback>",
    waitingBefore: "In attesa del blocco precedente…",
    loadingOnce: "Caricamento di Python (30 MB, una volta sola)…",
    runningFor: "In esecuzione… {{seconds}} s",
    took: "{{seconds}} s",
  },
  block: {
    label: "Blocco Python {{number}}",
    keepFailed: "Non è stato possibile conservare l’output. Riprova.",
    keep: "Conserva l’output",
    clear: "Cancella",
    kept: "Output conservato sotto il blocco.",
    conflict: "Modificato altrove — viene mostrata la versione più recente; tocca di nuovo.",
    code: "Codice",
    ran: "Eseguito {{time}}",
    keptOutput: "Output conservato",
    keptRan: "eseguito {{time}}",
  },
  output: {
    label: "Output del blocco",
    caption_one: "Tabella {{number}} del blocco, {{n}} riga",
    caption_many: "Tabella {{number}} del blocco, {{n}} righe",
    caption_other: "Tabella {{number}} del blocco, {{n}} righe",
    showingRows: "{{rows}} righe su {{totalRows}}",
    showingColumns: "{{columns}} colonne su {{totalColumns}}",
    showingBoth: "{{rows}} righe su {{totalRows}} e {{columns}} colonne su {{totalColumns}}",
  },
  editor: {
    label: "Codice Python",
  },
} satisfies Messages<typeof en>;
