// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Aggiungi articoli",
    search: "Cerca su Wikipedia o incolla un link",
    languages: "Le tue lingue di Wikipedia: {{names}}",
    direct: "Aggiunto così come l'hai dato",
    meanings: "Più significati: mostrali",
    already: "Già in <note>{{path}}</note>",
    add_one: "Aggiungi {{n}} articolo",
    add_many: "Aggiungi {{n}} di articoli",
    add_other: "Aggiungi {{n}} articoli",
    added: "Aggiunto come <note>{{path}}</note>",
    none: "Nulla trovato su Wikipedia nelle tue lingue.",
    into: "In {{folder}}",
    selected: "Selezionati",
    outcomes: "Com'è andata",
    tooMany: "Al massimo {{max}} alla volta.",
  },
  article: {
    label: "Voce di Wikipedia",
    source: "Wikipedia",
    language: "Lingua mostrata",
    asOf: "al {{date}}",
    licence: "CC BY-SA",
    newer: "Più recente su Wikipedia: {{names}}",
    gained: "ora anche in {{names}}",
    update: "Aggiorna",
    updated: "Aggiornato.",
    writeAbout: "Scrivine",
    open: "Apri su Wikipedia",
    notEdited: "Le voci di Wikipedia non si modificano qui.",
    attribution: "Da Wikipedia, «{{title}}», CC BY-SA 4.0 · <site>originale</site>",
  },
  languages: {
    title: "Lingue di Wikipedia",
    lead: "Gli articoli si mostrano nella prima delle tue lingue in cui esistono. La scelta vale su ogni dispositivo.",
    find: "Trova una lingua",
    chosen: "Le tue lingue, in ordine",
    others: "Altre lingue",
    up: "Sposta {{name}} su",
    down: "Sposta {{name}} giù",
    limit: "Scegli da 1 a {{max}} lingue.",
    position: "{{name}}, {{at}} di {{total}}",
  },
} satisfies Messages<typeof en>;
