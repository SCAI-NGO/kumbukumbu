// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Sinalizador",
  none: "Sem sinalizador",
  label: {
    red: "Vermelho",
    green: "Verde",
    blue: "Azul",
    purple: "Roxo",
    yellow: "Amarelo",
    white: "Branco",
    done: "Concluído",
    important: "Importante",
  },
  name: {
    red: "Sinalizador vermelho",
    green: "Sinalizador verde",
    blue: "Sinalizador azul",
    purple: "Sinalizador roxo",
    yellow: "Sinalizador amarelo",
    white: "Sinalizador branco",
    done: "Concluído",
    important: "Importante",
  },
  chips: {
    label: "Filtrar por sinalizador",
    any: "Qualquer sinalizador",
  },
  line: {
    change: "Trocar o sinalizador",
  },
  menu: {
    inText: "Este sinalizador está escrito no texto da nota ({{tag}}); altere-o lá.",
    readOnly: "Você só pode ler esta nota.",
  },
  tick: {
    question: "Marcar também como concluída no calendário?",
    justFlag: "Só o sinalizador",
    markDone: "Marcar como concluída",
  },
  written: {
    label: "Sinalizador alterado",
    removed: "Sinalizador removido",
    ticked: "Marcado",
    tickedAndDone: "Marcado e concluído no calendário",
    important: "Marcada como importante",
    flagged: "Sinalizada: {{flag}}",
  },
} satisfies Messages<typeof en>;
