// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Stand vom {{when}}",
  loading: "Wird geladen …",
  off: "Veröffentlichte Notizen lassen sich auf diesem Server nicht lesen.",
  busy: "Zu viele Versuche; warte eine Minute und versuch es dann noch einmal.",
  failed: "Die Notiz ließ sich nicht laden; versuch es später noch einmal.",
  copyFailed: "Kopieren hat nicht geklappt. Markiere den Text und kopiere ihn von Hand.",
  contents: "Inhalt",
  copyMarkdown: "Als Markdown kopieren",
  aiLink: {
    label: "Link für deine KI",
    valid: "Gültig bis {{time}} Uhr. Bis dahin können alle mit diesem Link die Notiz lesen: Er ist zum Abrufen durch eine KI gedacht, nicht zum Posten in einem Chat.",
    none: "Der Link ließ sich nicht erstellen: Öffne den Link der Notiz noch einmal.",
    failed: "Der Link ließ sich nicht erstellen; versuch es später noch einmal.",
  },
  form: {
    label: "Veröffentlichte Notiz lesen",
    enterCode: "Gib den Code ein, den du bekommen hast",
    wrong: "Dieser Code öffnet keine veröffentlichte Notiz.",
    read: "Lesen",
  },
  password: {
    label: "Passwort für diese Notiz",
    enter: "Diese Notiz fragt nach einem Passwort. Gib das ein, das du bekommen hast.",
    wrong: "Dieses Passwort öffnet die Notiz nicht.",
  },
  diagram: {
    tooLarge: "Dieses Diagramm ist zu groß, um es hier zu zeichnen.",
    draw: "Diagramm zeichnen",
    drawing: "Diagramm wird gezeichnet …",
    failed: "Dieses Diagramm lässt sich nicht zeichnen: {{reason}}",
    unavailable: "Diagramme lassen sich gerade nicht zeichnen.",
    notShown: "Das Bild ließ sich nicht anzeigen.",
    hideSource: "Quelltext ausblenden",
    showSource: "Quelltext anzeigen",
    fit: "Einpassen",
    fullSize: "Originalgröße",
    alt: "Diagramm",
    altOfType: "Diagramm ({{type}})",
  },
} satisfies Messages<typeof en>;
