// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Abrufprotokoll",
  titleAll: "Abrufprotokoll, alle Vaults",
  needsConnection: "Das Abrufprotokoll braucht eine Verbindung. Sobald du wieder online bist, ist es zurück.",
  period: "Zeitraum",
  days_one: "{{n}} Tag",
  days_other: "{{n}} Tage",
  loading: "Wird geladen …",
  none_one: "Keine Abrufe am letzten Tag.",
  none_other: "Keine Abrufe in den letzten {{n}} Tagen.",
  summaryCaption: "Abrufe nach Person, App und Quelle",
  entriesCaption: "Abrufe, neueste zuerst",
  columns: {
    fetches: "Abrufe",
    person: "Person",
    app: "App",
    source: "Quelle",
    last: "Zuletzt",
    time: "Zeit",
    status: "Status",
    size: "Größe",
    target: "Ziel",
  },
  older: "Ältere Abrufe anzeigen",
  urlAsIs: "URL, wie angegeben",
  noneCell: "keins",
} satisfies Messages<typeof en>;
