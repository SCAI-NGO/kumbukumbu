// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Chi ha scritto cosa",
  needsConnection: "“Chi ha scritto cosa” ha bisogno di una connessione. Sarà di nuovo disponibile appena torni online.",
  loading: "Caricamento…",
  empty: "Questa nota è vuota: nessuno ci ha ancora scritto.",
  sections: "Sezioni",
  writers: "Autori",
  writersOf: "Autori di {{title}}",
  device: "Dispositivo Obsidian",
  agent: "agente",
  legend: {
    firstBy_one: "{{n}} sezione di {{name}}",
    firstBy_many: "{{n}} sezioni di {{name}}",
    firstBy_other: "{{n}} sezioni di {{name}}",
    by: "{{n}} di {{name}}",
    firstBefore_one: "{{n}} sezione di prima del {{day}}",
    firstBefore_many: "{{n}} sezioni di prima del {{day}}",
    firstBefore_other: "{{n}} sezioni di prima del {{day}}",
    before: "{{n}} di prima del {{day}}",
  },
  dropped: "La registrazione di chi ha scritto ogni riga è ripartita il {{when}}, dopo più di {{max}} cambi di autore; le righe di prima sono più vecchie di così.",
  since: "Kumbu² registra chi ha scritto ogni riga a partire dalla versione 0.6.0; le righe di prima del {{when}} sono più vecchie di quanto conservi la cronologia della nota.",
  before: "Prima del {{when}}",
  andOthers: "{{name}} e altri",
  count: {
    before_one: "Prima del {{when}}, {{n}} riga",
    before_many: "Prima del {{when}}, {{n}} righe",
    before_other: "Prima del {{when}}, {{n}} righe",
    by_one: "{{name}}, {{n}} riga, <when></when>",
    by_many: "{{name}}, {{n}} righe, <when></when>",
    by_other: "{{name}}, {{n}} righe, <when></when>",
  },
} satisfies Messages<typeof en>;
