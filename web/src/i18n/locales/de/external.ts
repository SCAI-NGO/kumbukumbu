// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Hinzufügen aus",
    titleOne: "Aus {{source}} hinzufügen",
    into: "Nach {{folder}}",
    source: "Quelle",
  },
  zotero: {
    search: "Deine Zotero-Bibliothek durchsuchen oder einen Link, Schlüssel oder DOI einfügen",
    library: "Bibliothek",
    myLibrary: "Meine Bibliothek",
    collection: "Sammlung",
    allItems: "Alle Einträge",
    annotated: "Nur mit Anmerkungen",
    pdf: "PDF",
    noPdf: "Kein PDF",
    annotations_one: "{{n}} Anmerkung",
    annotations_other: "{{n}} Anmerkungen",
    direct: "Wird so hinzugefügt, wie angegeben",
    already: "Schon in <note>{{path}}</note>",
    joins: "Schon in <note>{{path}}</note> ({{name}} hat es hinzugefügt): Deine Anmerkungen kommen dazu",
    joinsUnnamed: "Schon in <note>{{path}}</note>: Deine Anmerkungen kommen dazu",
    private_one: "{{n}} deiner Anmerkungen ist in Zotero mit „private“ getaggt: Sie bleibt aus diesem geteilten Vault draußen.",
    private_other: "{{n}} deiner Anmerkungen sind in Zotero mit „private“ getaggt: Sie bleiben aus diesem geteilten Vault draußen.",
    connect: "Verbinde zuerst deine Zotero-Bibliothek: <settings>Einstellungen › Zotero</settings>. Jeden Zotero-Eintrag in diesem Vault kannst du auch ohne sie lesen.",
    none: "Nichts in dieser Bibliothek passt.",
    selected: "Ausgewählt",
    add: "Einträge hinzufügen",
    addN_one: "{{n}} Eintrag hinzufügen",
    addN_other: "{{n}} Einträge hinzufügen",
    added: "Hinzugefügt als <note>{{path}}</note>",
    outcomes: "Was daraus wurde",
    tooMany: "Höchstens {{max}} auf einmal.",
  },
  movesNeedConnection: "Braucht eine Verbindung: Die Links darauf werden auf dem Server angepasst.",
} satisfies Messages<typeof en>;
