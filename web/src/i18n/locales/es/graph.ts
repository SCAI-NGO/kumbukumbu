// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Grafo",
  close: "Cerrar grafo",
  options: "Opciones del grafo",
  depth: "Profundidad",
  depthOf: "Profundidad {{depth}}",
  more: "Opciones",
  list: "Lista",
  fit: "Ajustar",
  sizeBy: "Tamaño según",
  sizes: { links: "Enlaces", backlinks: "Retroenlaces", length: "Longitud" },
  toggles: { days: "Notas diarias", attachments: "Adjuntos", ghosts: "Fantasmas", preview: "Vista previa", suggestions: "Sugerencias" },
  needsConnection: "El grafo necesita conexión. Vuelve en cuanto vuelvas tú.",
  couldNotDraw: "No se ha podido dibujar el grafo.",
  drawing: "Dibujando el grafo…",
  noLinks: "Aún no hay enlaces",
  neighbours: "Vecinas",
  ghostInList: "{{title}}<dim>, aún sin nota</dim>",
  other: {
    otherVault: "Otro panel: en otra bóveda",
    notConnected: "Otro panel: sin conexión",
    farther: "Otro panel: a más de {{n}} pasos",
    steps_one: "Otro panel: a {{n}} paso",
    steps_many: "Otro panel: a {{n}} pasos",
    steps_other: "Otro panel: a {{n}} pasos",
  },
  similarity: {
    busy: "Similitud sin medir: el servidor está ocupado. Inténtalo de nuevo en un momento.",
    preparing: "Similitud aún sin medir: la búsqueda semántica se está preparando",
    notMeasured: "Similitud sin medir",
    notMeasuredBecause: "Similitud sin medir: {{reason}}",
    measured_one: "Similitud medida en {{measured}} de {{links}} enlace",
    measured_many: "Similitud medida en {{measured}} de {{links}} enlaces",
    measured_other: "Similitud medida en {{measured}} de {{links}} enlaces",
  },
  canvas: {
    graphOf: "Grafo de {{title}}",
    ghost: "{{title}}, aún sin nota",
    node_one: "{{title}}, {{in}} enlace entrante, {{out}} salientes",
    node_many: "{{title}}, {{in}} enlaces entrantes, {{out}} salientes",
    node_other: "{{title}}, {{in}} enlaces entrantes, {{out}} salientes",
    query_one: "{{title}}, consulta, {{in}} enlace entrante, {{out}} salientes",
    query_many: "{{title}}, consulta, {{in}} enlaces entrantes, {{out}} salientes",
    query_other: "{{title}}, consulta, {{in}} enlaces entrantes, {{out}} salientes",
    suggested: "Enlace sugerido: {{title}}",
  },
  preview: {
    noNote: "Aún sin nota",
    changed: "modificada {{ago}}",
  },
  card: {
    openBeside: "Abrir al lado",
  },
  suggestion: {
    hidden: "Oculta: no se volverá a sugerir",
    similar: "Similar en significado, sin enlazar",
    addLink: "Añadir enlace",
    notRelated: "No relacionada",
  },
} satisfies Messages<typeof en>;
