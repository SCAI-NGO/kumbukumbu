// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Añadir desde",
    titleOne: "Añadir desde {{source}}",
    into: "En {{folder}}",
    source: "Fuente",
  },
  zotero: {
    search: "Busca en tu biblioteca de Zotero, o pega un enlace, una clave o un DOI",
    library: "Biblioteca",
    myLibrary: "Mi biblioteca",
    collection: "Colección",
    allItems: "Todos los elementos",
    annotated: "Solo anotados",
    pdf: "PDF",
    noPdf: "Sin PDF",
    annotations_one: "{{n}} anotación",
    annotations_many: "{{n}} de anotaciones",
    annotations_other: "{{n}} anotaciones",
    direct: "Se añade tal como lo diste",
    already: "Ya está en <note>{{path}}</note>",
    joins: "Ya está en <note>{{path}}</note> ({{name}} lo añadió): tus anotaciones se suman",
    joinsUnnamed: "Ya está en <note>{{path}}</note>: tus anotaciones se suman",
    private_one: "{{n}} de tus anotaciones está marcada como privada en Zotero: queda fuera de esta bóveda compartida.",
    private_many: "{{n}} de tus anotaciones están marcadas como privadas en Zotero: quedan fuera de esta bóveda compartida.",
    private_other: "{{n}} de tus anotaciones están marcadas como privadas en Zotero: quedan fuera de esta bóveda compartida.",
    connect: "Conecta primero tu biblioteca de Zotero: <settings>Ajustes › Zotero</settings>. Sin ella puedes leer cada elemento de Zotero de esta bóveda.",
    none: "Nada en esta biblioteca coincide.",
    selected: "Seleccionados",
    add: "Añadir elementos",
    addN_one: "Añadir {{n}} elemento",
    addN_many: "Añadir {{n}} de elementos",
    addN_other: "Añadir {{n}} elementos",
    added: "Añadido como <note>{{path}}</note>",
    outcomes: "Qué pasó con ellos",
    tooMany: "Como máximo {{max}} a la vez.",
  },
  movesNeedConnection: "Necesita conexión: los enlaces a él se actualizan en el servidor.",
} satisfies Messages<typeof en>;
