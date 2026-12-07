// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "No se entiende {{form}}; escribe $<name> para un grupo con nombre, $1 para uno numerado, $& para la coincidencia entera, $$ para un signo de dólar",
  bar: {
    label: "Buscar en la nota",
    find: "Buscar",
    noMatches: "Sin coincidencias",
    atOf: "{{at}} de {{total}}",
    atOfMore: "{{at}} de {{total}}+",
    replaced_one: "{{count}} reemplazo. {{status}}",
    replaced_many: "{{count}} reemplazos. {{status}}",
    replaced_other: "{{count}} reemplazos. {{status}}",
    matches: "Coincidencias",
    previous: "Coincidencia anterior",
    next: "Coincidencia siguiente",
    close: "Cerrar búsqueda",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Distinguir mayúsculas",
    wholeWord: "Palabra completa",
    regex: "Expresión regular",
    replace: "Reemplazar",
    replaceWith: "Reemplazar con",
    replaceAll: "Reemplazar todo",
  },
} satisfies Messages<typeof en>;
