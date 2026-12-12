// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Artikel hinzufügen",
    search: "Wikipedia durchsuchen oder Link einfügen",
    languages: "Deine Wikipedia-Sprachen: {{names}}",
    direct: "Wird so hinzugefügt, wie angegeben",
    meanings: "Mehrere Bedeutungen: anzeigen",
    already: "Schon in <note>{{path}}</note>",
    add_one: "{{n}} Artikel hinzufügen",
    add_other: "{{n}} Artikel hinzufügen",
    added: "Hinzugefügt als <note>{{path}}</note>",
    none: "Nichts auf Wikipedia in deinen Sprachen gefunden.",
    into: "Nach {{folder}}",
    selected: "Ausgewählt",
    outcomes: "Was daraus wurde",
    tooMany: "Höchstens {{max}} auf einmal.",
  },
  article: {
    label: "Wikipedia-Artikel",
    source: "Wikipedia",
    language: "Angezeigte Sprache",
    asOf: "Stand {{date}}",
    licence: "CC BY-SA",
    newer: "Neuer auf Wikipedia: {{names}}",
    gained: "jetzt auch auf {{names}}",
    update: "Aktualisieren",
    updated: "Aktualisiert.",
    writeAbout: "Darüber schreiben",
    open: "Auf Wikipedia öffnen",
    notEdited: "Wikipedia-Artikel werden hier nicht bearbeitet.",
    attribution: "Aus Wikipedia, „{{title}}“, CC BY-SA 4.0 · <site>Original</site>",
    tooMany: "Es gibt schon 99 Notizen über {{name}}; benenne eine um und versuche es noch einmal.",
  },
  languages: {
    title: "Wikipedia-Sprachen",
    lead: "Artikel erscheinen in der ersten deiner Sprachen, die sie haben. Deine Wahl gilt auf jedem Gerät.",
    find: "Sprache suchen",
    chosen: "Deine Sprachen, in Reihenfolge",
    others: "Weitere Sprachen",
    up: "{{name}} nach oben",
    down: "{{name}} nach unten",
    limit: "Wähle 1 bis {{max}} Sprachen.",
    position: "{{name}}, {{at}} von {{total}}",
  },
} satisfies Messages<typeof en>;
