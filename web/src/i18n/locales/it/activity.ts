// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Tu", others: "Altre persone", agents: "Agenti" },
  chart: {
    legend: "Legenda",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Scritture al giorno. I tasti freccia passano da un giorno all’altro.",
  },
  page: {
    offline: "Il grafico dell’attività ha bisogno di una connessione al server.",
    intro_one: "Note e file scritti al giorno, nell’arco di {{n}} giorno. Una nota conta una volta per ogni sessione di scrittura, per quanto spesso sia stata salvata.",
    intro_many: "Note e file scritti al giorno, negli ultimi {{n}} giorni. Una nota conta una volta per ogni sessione di scrittura, per quanto spesso sia stata salvata.",
    intro_other: "Note e file scritti al giorno, negli ultimi {{n}} giorni. Una nota conta una volta per ogni sessione di scrittura, per quanto spesso sia stata salvata.",
    vaults: "Vault",
    allVaults: "Tutti i vault",
    quiet: "Nulla di scritto in questo periodo. Le scritture si contano a partire da Kumbu² 0.9.0.",
  },
} satisfies Messages<typeof en>;
