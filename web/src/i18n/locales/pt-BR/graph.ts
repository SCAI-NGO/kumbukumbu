// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Grafo",
  close: "Fechar grafo",
  options: "Opções do grafo",
  depth: "Profundidade",
  depthOf: "Profundidade {{depth}}",
  more: "Opções",
  list: "Lista",
  fit: "Ajustar",
  sizeBy: "Tamanho por",
  sizes: { links: "Links", backlinks: "Links de entrada", length: "Comprimento" },
  toggles: { days: "Notas diárias", attachments: "Anexos", ghosts: "Fantasmas", preview: "Pré-visualização", suggestions: "Sugestões" },
  needsConnection: "O grafo precisa de conexão. Volta assim que você estiver on-line.",
  couldNotDraw: "Não foi possível desenhar o grafo.",
  drawing: "Desenhando o grafo…",
  noLinks: "Ainda sem links",
  neighbours: "Vizinhos",
  ghostInList: "{{title}}<dim>, ainda sem nota</dim>",
  other: {
    otherVault: "Outro painel: em outro cofre",
    notConnected: "Outro painel: sem conexão",
    farther: "Outro painel: a mais de {{n}} passos",
    steps_one: "Outro painel: a {{n}} passo",
    steps_many: "Outro painel: a {{n}} passos",
    steps_other: "Outro painel: a {{n}} passos",
  },
  similarity: {
    busy: "Semelhança não medida: o servidor está ocupado. Tente de novo daqui a pouco.",
    preparing: "Semelhança ainda não medida: a busca semântica está sendo preparada",
    notMeasured: "Semelhança não medida",
    notMeasuredBecause: "Semelhança não medida: {{reason}}",
    measured_one: "Semelhança medida em {{measured}} de {{links}} link",
    measured_many: "Semelhança medida em {{measured}} de {{links}} links",
    measured_other: "Semelhança medida em {{measured}} de {{links}} links",
  },
  canvas: {
    graphOf: "Grafo de {{title}}",
    ghost: "{{title}}, ainda sem nota",
    node_one: "{{title}}, {{in}} link de entrada, {{out}} de saída",
    node_many: "{{title}}, {{in}} links de entrada, {{out}} de saída",
    node_other: "{{title}}, {{in}} links de entrada, {{out}} de saída",
    query_one: "{{title}}, consulta, {{in}} link de entrada, {{out}} de saída",
    query_many: "{{title}}, consulta, {{in}} links de entrada, {{out}} de saída",
    query_other: "{{title}}, consulta, {{in}} links de entrada, {{out}} de saída",
    suggested: "Link sugerido: {{title}}",
  },
  preview: {
    noNote: "Ainda sem nota",
    changed: "alterada {{ago}}",
  },
  card: {
    openBeside: "Abrir ao lado",
  },
  suggestion: {
    hidden: "Oculta: não será sugerida de novo",
    similar: "Sentido parecido, sem link",
    addLink: "Adicionar link",
    notRelated: "Não tem relação",
  },
} satisfies Messages<typeof en>;
