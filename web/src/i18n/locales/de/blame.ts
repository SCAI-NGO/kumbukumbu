// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Wer schrieb was",
  needsConnection: "„Wer schrieb was“ braucht eine Verbindung. Sobald du wieder online bist, ist es zurück.",
  loading: "Wird geladen …",
  empty: "Diese Notiz ist leer: Noch niemand hat etwas hineingeschrieben.",
  sections: "Abschnitte",
  writers: "Schreibende",
  writersOf: "Schreibende von {{title}}",
  device: "Obsidian-Gerät",
  agent: "Agent",
  legend: {
    firstBy_one: "{{n}} Abschnitt von {{name}}",
    firstBy_other: "{{n}} Abschnitte von {{name}}",
    by: "{{n}} von {{name}}",
    firstBefore_one: "{{n}} Abschnitt von vor dem {{day}}",
    firstBefore_other: "{{n}} Abschnitte von vor dem {{day}}",
    before: "{{n}} von vor dem {{day}}",
  },
  dropped: "Die Aufzeichnung, wer welche Zeile schrieb, begann am {{when}} neu, nach mehr als {{max}} Wechseln der Schreibenden; Zeilen von davor sind älter.",
  since: "Kumbu² zeichnet ab Version 0.6.0 auf, wer welche Zeile schrieb; Zeilen von vor dem {{when}} sind älter als das, was der Verlauf der Notiz aufbewahrt.",
  before: "Vor dem {{when}}",
  andOthers: "{{name}} und andere",
  count: {
    before_one: "Vor dem {{when}}, {{n}} Zeile",
    before_other: "Vor dem {{when}}, {{n}} Zeilen",
    by_one: "{{name}}, {{n}} Zeile, <when></when>",
    by_other: "{{name}}, {{n}} Zeilen, <when></when>",
  },
} satisfies Messages<typeof en>;
