// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Attività",
    things: "attività",
    loading: "Lettura delle tue attività…",
    needsConnection: "Le tue attività vengono lette sul server. Riappariranno quando sarai di nuovo online.",
    empty: "Nessuna attività aperta. Ogni riga come «- [ ] Chiamare la banca» in una nota appare qui.",
    emptyVault: "Nessuna attività aperta in {{vault}}.",
    vaults: "Vault",
    allVaults: "Tutti i vault",
    noDate_one: "Senza data · {{count}}",
    noDate_many: "Senza data · {{count}}",
    noDate_other: "Senza data · {{count}}",
    ticked: "Fatta: {{title}}",
  },
  groups: { overdue: "Scadute", today: "Oggi", week: "Prossimi 7 giorni", later: "Più avanti", noDate: "Senza data" },
  meta: {
    due: "scadenza {{day}}",
    scheduled: "pianificata {{day}}",
    starts: "inizia {{day}}",
    repeats: "si ripete {{rule}}",
    priority: { highest: "priorità massima", high: "priorità alta", medium: "priorità media", low: "priorità bassa", lowest: "priorità minima" },
  },
  day: { label: "Attività" },
  whatsOn: { title: "Attività", all: "Tutte le attività" },
} satisfies Messages<typeof en>;
