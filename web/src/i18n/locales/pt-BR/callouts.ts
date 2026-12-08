// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Precisa de você",
    discovered: "✦ Descoberto para você",
    forReference: "Para consulta",
  },
  types: {
    conflict: "Conflito de sincronização",
    discovery: "Descoberta",
    question: "Pergunta",
    warning: "Aviso",
    answer: "Resposta",
    comment: "Comentário",
  },
  noTitle: "(sem título)",
  rows: {
    conflictMeta: "{{folder}} · cópia de conflito {{date}}",
    openBoth: "Abrir as duas",
    discoveryMeta: "em {{note}} · {{folder}}",
    new: "nova",
    open: "aberta",
    askItem: "Pedir a um agente…",
    mentionsYou: "Menciona você",
  },
  ask: {
    merge: "Mescle a cópia de conflito {{path}} em {{original}} e depois exclua a cópia.",
    answer: "Responda à pergunta em aberto em {{path}}, na linha {{line}}, com a skill answer-questions.",
    title: "Pedir a um agente",
    lead: "Cole isto no agente com que você trabalha. Ele lê e escreve a nota pelo Kumbu².",
    request: "Pedido",
  },
  page: {
    offline: "Os callouts precisam de conexão. Voltam assim que você estiver on-line.",
    loading: "Carregando…",
    title: "Callouts",
    things: "callouts",
    empty: "Nada esperando por você.",
    discoveredHint: "conexões que suas notas sugerem, mas nunca dizem",
    openOnly: "Só em aberto",
    more_one: "Mais {{n}} não exibido.",
    more_many: "Mais {{n}} não exibidos.",
    more_other: "Mais {{n}} não exibidos.",
    near: "Estas linhas parecem um callout, mas falta o “>”",
    notCallouts: "Não são callouts",
    nearMeta: "{{note}} · {{folder}} · linha {{line}}",
  },
} satisfies Messages<typeof en>;
