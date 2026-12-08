// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Aufgaben",
    things: "Aufgaben",
    loading: "Deine Aufgaben werden gelesen …",
    needsConnection: "Deine Aufgaben werden auf dem Server gelesen. Sie erscheinen wieder, sobald du online bist.",
    empty: "Keine offenen Aufgaben. Jede Zeile wie „- [ ] Bank anrufen“ in einer Notiz erscheint hier.",
    emptyVault: "Keine offenen Aufgaben in {{vault}}.",
    vaults: "Vaults",
    allVaults: "Alle Vaults",
    noDate_one: "Ohne Datum · {{count}}",
    noDate_other: "Ohne Datum · {{count}}",
    ticked: "Erledigt: {{title}}",
  },
  groups: { overdue: "Überfällig", today: "Heute", week: "Nächste 7 Tage", later: "Später", noDate: "Ohne Datum" },
  meta: {
    due: "fällig {{day}}",
    scheduled: "geplant {{day}}",
    starts: "beginnt {{day}}",
    repeats: "wiederholt sich {{rule}}",
    priority: { highest: "höchste Priorität", high: "hohe Priorität", medium: "mittlere Priorität", low: "niedrige Priorität", lowest: "niedrigste Priorität" },
  },
  day: { label: "Aufgaben" },
  whatsOn: { title: "Aufgaben", all: "Alle Aufgaben" },
} satisfies Messages<typeof en>;
