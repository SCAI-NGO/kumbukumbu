// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Registro dei recuperi",
  titleAll: "Registro dei recuperi, tutti i vault",
  needsConnection: "Il registro dei recuperi ha bisogno di una connessione. Sarà di nuovo disponibile appena torni online.",
  period: "Periodo",
  days_one: "{{n}} giorno",
  days_many: "{{n}} giorni",
  days_other: "{{n}} giorni",
  loading: "Caricamento…",
  none_one: "Nessun recupero nell’ultimo giorno.",
  none_many: "Nessun recupero negli ultimi {{n}} giorni.",
  none_other: "Nessun recupero negli ultimi {{n}} giorni.",
  summaryCaption: "Recuperi per persona, app e fonte",
  entriesCaption: "Recuperi, dal più recente",
  columns: {
    fetches: "Recuperi",
    person: "Persona",
    app: "App",
    source: "Fonte",
    last: "Ultimo",
    time: "Ora",
    status: "Stato",
    size: "Dimensione",
    target: "Destinazione",
  },
  older: "Mostra recuperi meno recenti",
  urlAsIs: "URL così come indicato",
  noneCell: "nessuno",
} satisfies Messages<typeof en>;
