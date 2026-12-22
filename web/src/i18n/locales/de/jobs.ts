// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Semantische Suche",
    pdfText: "PDFs werden gelesen",
    driveIndex: "Laufwerk wird indexiert",
    reEncryption: "Neu verschlüsseln",
    pdfNotes: "Aus einem PDF werden Notizen",
    other: "Ein Hintergrund-Job",
  },
  section: {
    needs: "Braucht dich",
    running: "Läuft",
    waiting: "Wartet",
    paused: "Pausiert",
  },
  reason: {
    failed: "Dateien, die sich nicht indexieren ließen: {{n}}. Sie werden nur über ihre Wörter gefunden.",
    budget: "Das Budget dieses Monats für die semantische Suche ist aufgebraucht. Am {{date}} geht es von selbst weiter; bis dahin wird noch nicht Indexiertes über seine Wörter gefunden.",
    rate: "Es geht langsam weiter, weil dieser Server die Tokens pro Minute begrenzt.",
    providerDown: "Das Embedding-Modell oder sein Anbieter antwortet nicht. Sobald es wieder antwortet, geht es von selbst weiter.",
    modelPreparing: "Das Embedding-Modell lädt noch. Es geht von selbst los.",
    sidecarDown: "Der PDF-Leser antwortet nicht. Sobald er wieder antwortet, geht es von selbst weiter.",
    nextCheck: "Es geht bei der nächsten Prüfung des Laufwerks weiter, innerhalb von 15 Minuten.",
    retry: "Der letzte Versuch ist fehlgeschlagen. Der Server versucht es von selbst wieder.",
    unauthorised: "Der Server des Laufwerks hat das Passwort abgelehnt, deshalb wird dieses Laufwerk nicht mehr geprüft.",
    outOfSpace: "Dein Speicher ist voll, deshalb wird der Rest dieses Laufwerks nicht indexiert.",
    turn: "Wartet, bis es an der Reihe ist.",
  },
  page: {
    intro: "Was der Server noch für deine Vaults tut. Du kannst weitermachen: Es läuft ohne dich weiter.",
    offline: "Offline kann diese Seite den Server nicht fragen, was er gerade tut.",
    emptyTitle: "Es läuft nichts",
    empty: "Alle deine Notizen und PDFs sind indexiert.",
    left: "noch {{n}}",
    of: "{{done}} von {{total}}",
    pages: "Seite {{done}} von {{total}}",
    showQueue: "Warteschlange zeigen",
    showFailed: "Zeigen, welche",
    hide: "Dateien ausblenden",
    now: "jetzt",
    more: "und {{n}} weitere",
    queueEmpty: "Die Warteschlange ist leer.",
    retry: "Erneut versuchen",
    driveSettings: "Einstellungen des Laufwerks öffnen",
    review: "Entwurf prüfen",
    openNote: "Notiz öffnen",
  },
  side: {
    working: "Arbeitet im Hintergrund",
    needs_one: "{{n}} Hintergrund-Job braucht dich",
    needs_other: "{{n}} Hintergrund-Jobs brauchen dich",
  },
} satisfies Messages<typeof en>;
