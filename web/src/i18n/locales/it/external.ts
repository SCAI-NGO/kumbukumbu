// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Aggiungi da",
    titleOne: "Aggiungi da {{source}}",
    into: "In {{folder}}",
    source: "Fonte",
  },
  zotero: {
    search: "Cerca nella tua libreria Zotero, o incolla un link, una chiave o un DOI",
    library: "Libreria",
    myLibrary: "La mia libreria",
    collection: "Collezione",
    allItems: "Tutti gli elementi",
    annotated: "Solo annotati",
    pdf: "PDF",
    noPdf: "Nessun PDF",
    annotations_one: "{{n}} annotazione",
    annotations_many: "{{n}} di annotazioni",
    annotations_other: "{{n}} annotazioni",
    direct: "Aggiunto così come l'hai dato",
    already: "Già in <note>{{path}}</note>",
    joins: "Già in <note>{{path}}</note> (l'ha aggiunto {{name}}): le tue annotazioni si aggiungono",
    joinsUnnamed: "Già in <note>{{path}}</note>: le tue annotazioni si aggiungono",
    private_one: "{{n}} delle tue annotazioni è contrassegnata come privata in Zotero: resta fuori da questo vault condiviso.",
    private_many: "{{n}} delle tue annotazioni sono contrassegnate come private in Zotero: restano fuori da questo vault condiviso.",
    private_other: "{{n}} delle tue annotazioni sono contrassegnate come private in Zotero: restano fuori da questo vault condiviso.",
    connect: "Collega prima la tua libreria Zotero: <settings>Impostazioni › Zotero</settings>. Anche senza puoi leggere ogni elemento Zotero di questo vault.",
    none: "Niente in questa libreria corrisponde.",
    selected: "Selezionati",
    add: "Aggiungi elementi",
    addN_one: "Aggiungi {{n}} elemento",
    addN_many: "Aggiungi {{n}} di elementi",
    addN_other: "Aggiungi {{n}} elementi",
    added: "Aggiunto come <note>{{path}}</note>",
    outcomes: "Com'è andata",
    tooMany: "Al massimo {{max}} alla volta.",
  },
  movesNeedConnection: "Serve una connessione: i link che vi puntano vengono aggiornati sul server.",
} satisfies Messages<typeof en>;
