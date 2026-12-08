// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Te necesita",
    discovered: "✦ Descubierto para ti",
    forReference: "Para consulta",
  },
  types: {
    conflict: "Conflicto de sincronización",
    discovery: "Descubrimiento",
    question: "Pregunta",
    warning: "Advertencia",
    answer: "Respuesta",
    comment: "Comentario",
  },
  noTitle: "(sin título)",
  rows: {
    conflictMeta: "{{folder}} · copia en conflicto {{date}}",
    openBoth: "Abrir ambas",
    discoveryMeta: "en {{note}} · {{folder}}",
    new: "nuevo",
    open: "abierta",
    askItem: "Pedírselo a un agente…",
    mentionsYou: "Te menciona",
  },
  ask: {
    merge: "Fusiona la copia en conflicto {{path}} con {{original}} y luego elimina la copia.",
    answer: "Responde la pregunta abierta en {{path}}, en la línea {{line}}, con la habilidad answer-questions.",
    title: "Pedírselo a un agente",
    lead: "Pega esto en el agente con el que trabajas. Lee y escribe la nota a través de Kumbu².",
    request: "Petición",
  },
  page: {
    offline: "Los callouts necesitan conexión. Vuelven en cuanto vuelvas tú.",
    loading: "Cargando…",
    title: "Callouts",
    things: "callouts",
    empty: "No hay nada esperándote.",
    discoveredHint: "conexiones que tus notas implican pero nunca dicen",
    openOnly: "Solo abiertas",
    more_one: "{{n}} más sin mostrar.",
    more_many: "{{n}} más sin mostrar.",
    more_other: "{{n}} más sin mostrar.",
    near: "Estas líneas parecen un callout, pero les falta «>»",
    notCallouts: "No son callouts",
    nearMeta: "{{note}} · {{folder}} · línea {{line}}",
  },
} satisfies Messages<typeof en>;
