// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python wurde gestoppt: Die Variablen sind weg.",
    unavailable: {
      off: "Python ist hier nicht verfügbar: Auf diesem Server ist es abgeschaltet.",
      browser: "Python ist hier nicht verfügbar: Dieser Browser kann es nicht ausführen.",
    },
    unavailableBecause: "Python ist hier nicht verfügbar: {{reason}}",
    failed: "Fehlgeschlagen",
    failedWith: "Fehlgeschlagen: {{name}}",
    running: "Läuft",
    waiting: "Wartet",
    loading: "Python wird geladen …",
    stoppedShort: "Gestoppt",
    finished: "Fertig in {{seconds}} s",
    stop: "Stopp",
    run: "Ausführen",
    restart: "Neu starten",
    preview: "<strong>Vorschau.</strong> Python läuft in deinem Browser. <feedback>Sag uns, was du brauchst</feedback>",
    waitingBefore: "Wartet auf den Block davor …",
    loadingOnce: "Python wird geladen (30 MB, einmalig) …",
    runningFor: "Läuft … {{seconds}} s",
    took: "{{seconds}} s",
  },
  block: {
    label: "Python-Block {{number}}",
    keepFailed: "Die Ausgabe konnte nicht behalten werden. Versuch es noch einmal.",
    keep: "Ausgabe behalten",
    clear: "Leeren",
    kept: "Ausgabe unter dem Block behalten.",
    conflict: "Anderswo geändert – die neuere Version wird gezeigt; tipp noch einmal.",
    code: "Code",
    ran: "Ausgeführt {{time}}",
    keptOutput: "Behaltene Ausgabe",
    keptRan: "ausgeführt {{time}}",
  },
  output: {
    label: "Ausgabe des Blocks",
    caption_one: "Tabelle {{number}} des Blocks, {{n}} Zeile",
    caption_other: "Tabelle {{number}} des Blocks, {{n}} Zeilen",
    showingRows: "{{rows}} von {{totalRows}} Zeilen werden gezeigt",
    showingColumns: "{{columns}} von {{totalColumns}} Spalten werden gezeigt",
    showingBoth: "{{rows}} von {{totalRows}} Zeilen und {{columns}} von {{totalColumns}} Spalten werden gezeigt",
  },
  editor: {
    label: "Python-Code",
  },
} satisfies Messages<typeof en>;
