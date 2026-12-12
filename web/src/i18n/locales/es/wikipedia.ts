// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Añadir artículos",
    search: "Buscar en Wikipedia o pegar un enlace",
    languages: "Tus idiomas de Wikipedia: {{names}}",
    direct: "Se añade tal como lo diste",
    meanings: "Varios significados: mostrarlos",
    already: "Ya está en <note>{{path}}</note>",
    add_one: "Añadir {{n}} artículo",
    add_many: "Añadir {{n}} de artículos",
    add_other: "Añadir {{n}} artículos",
    added: "Añadido como <note>{{path}}</note>",
    none: "No se encontró nada en Wikipedia en tus idiomas.",
    into: "En {{folder}}",
    selected: "Seleccionados",
    outcomes: "Qué pasó con ellos",
    tooMany: "Como máximo {{max}} a la vez.",
  },
  article: {
    label: "Artículo de Wikipedia",
    source: "Wikipedia",
    language: "Idioma mostrado",
    asOf: "a {{date}}",
    licence: "CC BY-SA",
    newer: "Más reciente en Wikipedia: {{names}}",
    gained: "ahora también en {{names}}",
    update: "Actualizar",
    updated: "Actualizado.",
    writeAbout: "Escribir sobre esto",
    open: "Abrir en Wikipedia",
    notEdited: "Los artículos de Wikipedia no se editan aquí.",
    attribution: "De Wikipedia, «{{title}}», CC BY-SA 4.0 · <site>original</site>",
  },
  languages: {
    title: "Idiomas de Wikipedia",
    lead: "Los artículos se muestran en el primero de tus idiomas que tengan. Tu elección vale en todos tus dispositivos.",
    find: "Buscar un idioma",
    chosen: "Tus idiomas, en orden",
    others: "Más idiomas",
    up: "Subir {{name}}",
    down: "Bajar {{name}}",
    limit: "Elige de 1 a {{max}} idiomas.",
    position: "{{name}}, {{at}} de {{total}}",
  },
} satisfies Messages<typeof en>;
