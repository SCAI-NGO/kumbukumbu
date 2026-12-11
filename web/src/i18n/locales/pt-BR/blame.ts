// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Quem escreveu o quê",
  needsConnection: "“Quem escreveu o quê” precisa de conexão. Volta assim que você estiver on-line.",
  loading: "Carregando…",
  empty: "Esta nota está vazia: ninguém escreveu nela ainda.",
  sections: "Trechos",
  writers: "Autores",
  writersOf: "Autores de {{title}}",
  device: "Dispositivo com Obsidian",
  agent: "agente",
  legend: {
    firstBy_one: "{{n}} trecho de {{name}}",
    firstBy_many: "{{n}} trechos de {{name}}",
    firstBy_other: "{{n}} trechos de {{name}}",
    by: "{{n}} de {{name}}",
    firstBefore_one: "{{n}} trecho de antes de {{day}}",
    firstBefore_many: "{{n}} trechos de antes de {{day}}",
    firstBefore_other: "{{n}} trechos de antes de {{day}}",
    before: "{{n}} de antes de {{day}}",
  },
  dropped: "O registro de quem escreveu cada linha recomeçou em {{when}}, depois de mais de {{max}} trocas de autor; as linhas de antes são mais antigas que isso.",
  since: "O Kumbu² registra quem escreveu cada linha desde a versão 0.6.0; as linhas de antes de {{when}} são mais antigas do que o histórico da nota guarda.",
  before: "Antes de {{when}}",
  andOthers: "{{name}} e outros",
  count: {
    before_one: "Antes de {{when}}, {{n}} linha",
    before_many: "Antes de {{when}}, {{n}} linhas",
    before_other: "Antes de {{when}}, {{n}} linhas",
    by_one: "{{name}}, {{n}} linha, <when></when>",
    by_many: "{{name}}, {{n}} linhas, <when></when>",
    by_other: "{{name}}, {{n}} linhas, <when></when>",
  },
} satisfies Messages<typeof en>;
