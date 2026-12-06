// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Du", others: "Andere Personen", agents: "Agenten" },
  chart: {
    legend: "Legende",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Schreibvorgänge pro Tag. Mit den Pfeiltasten wechselst du zwischen den Tagen.",
  },
  page: {
    offline: "Das Aktivitätsdiagramm braucht eine Verbindung zum Server.",
    intro_one: "Geschriebene Notizen und Dateien pro Tag, über den letzten {{n}} Tag. Eine Notiz zählt einmal pro Schreibphase, egal wie oft sie gespeichert wurde.",
    intro_other: "Geschriebene Notizen und Dateien pro Tag, über die letzten {{n}} Tage. Eine Notiz zählt einmal pro Schreibphase, egal wie oft sie gespeichert wurde.",
    vaults: "Vaults",
    allVaults: "Alle Vaults",
    quiet: "In diesem Zeitraum wurde nichts geschrieben. Schreibvorgänge werden ab Kumbu² 0.9.0 gezählt.",
  },
} satisfies Messages<typeof en>;
