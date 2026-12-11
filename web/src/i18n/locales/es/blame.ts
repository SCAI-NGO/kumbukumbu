// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Quién escribió qué",
  needsConnection: "«Quién escribió qué» necesita conexión. Vuelve en cuanto vuelvas tú.",
  loading: "Cargando…",
  empty: "Esta nota está vacía: nadie ha escrito en ella todavía.",
  sections: "Secciones",
  writers: "Autores",
  writersOf: "Autores de {{title}}",
  device: "Dispositivo de Obsidian",
  agent: "agente",
  legend: {
    firstBy_one: "{{n}} sección de {{name}}",
    firstBy_many: "{{n}} secciones de {{name}}",
    firstBy_other: "{{n}} secciones de {{name}}",
    by: "{{n}} de {{name}}",
    firstBefore_one: "{{n}} sección de antes del {{day}}",
    firstBefore_many: "{{n}} secciones de antes del {{day}}",
    firstBefore_other: "{{n}} secciones de antes del {{day}}",
    before: "{{n}} de antes del {{day}}",
  },
  dropped: "El registro de quién escribió cada línea empezó de nuevo el {{when}}, tras más de {{max}} cambios de autor; las líneas anteriores son más antiguas.",
  since: "Kumbu² registra quién escribió cada línea desde la versión 0.6.0; las líneas de antes del {{when}} son más antiguas que lo que guarda el historial de la nota.",
  before: "Antes del {{when}}",
  andOthers: "{{name}} y otros",
  count: {
    before_one: "Antes del {{when}}, {{n}} línea",
    before_many: "Antes del {{when}}, {{n}} líneas",
    before_other: "Antes del {{when}}, {{n}} líneas",
    by_one: "{{name}}, {{n}} línea, <when></when>",
    by_many: "{{name}}, {{n}} líneas, <when></when>",
    by_other: "{{name}}, {{n}} líneas, <when></when>",
  },
} satisfies Messages<typeof en>;
