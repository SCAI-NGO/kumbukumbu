// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/handoff";

export default {
  title: "Passar para um agente",
  titleOpen: "Passada para o agente",
  titleDone: "Feita pelo agente",
  task: "O que o agente deve fazer?",
  hint: "Seu agente encontra esta nota com a tarefa quando você pedir que ele cuide das notas passadas para ele.",
  hintOthers: "Como não é uma tarefa sua, seu agente a lista à parte e pergunta a você antes de fazê-la.",
  readOnly: "Você pode ler esta nota, mas não pode passá-la para um agente.",
  withdraw: "Retirar",
  clear: "Limpar",
  hand: "Passar para o agente",
  save: "Salvar tarefa",
  again: "Passar de novo",
  askedBy: "{{who}} passou para o agente {{when}}.",
  askedByYou: "Você passou para o agente {{when}}.",
  askedByOthers: "Outra pessoa neste cofre definiu ou alterou esta tarefa.",
  askedByUnknown: "Foi passada para o agente antes de o Kumbu² registrar quem escreveu o quê.",
  waiting: "Esperando o agente.",
  doneBy: "{{who}} marcou como concluída em {{day}}.",
  doneByYou: "Você marcou como concluída em {{day}}.",
  done: "Marcada como concluída em {{day}}.",
  voiceSuggestion: "Organize esta transcrição ditada: pontuação, gramática, parágrafos e títulos; mantenha minhas palavras. Onde algo não fizer sentido, me pergunte em vez de adivinhar.",
} satisfies Messages<typeof en>;
