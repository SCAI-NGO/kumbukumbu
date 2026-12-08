// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} não foi entendido; escreva $<name> para um grupo nomeado, $1 para um numerado, $& para a correspondência inteira e $$ para um cifrão",
  bar: {
    label: "Localizar na nota",
    find: "Localizar",
    noMatches: "Nenhum resultado",
    atOf: "{{at}} de {{total}}",
    atOfMore: "{{at}} de {{total}}+",
    replaced_one: "{{count}} substituído. {{status}}",
    replaced_many: "{{count}} substituídos. {{status}}",
    replaced_other: "{{count}} substituídos. {{status}}",
    matches: "Resultados",
    previous: "Resultado anterior",
    next: "Próximo resultado",
    close: "Fechar a busca",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Diferenciar maiúsculas e minúsculas",
    wholeWord: "Palavra inteira",
    regex: "Expressão regular",
    replace: "Substituir",
    replaceWith: "Substituir por",
    replaceAll: "Substituir tudo",
  },
} satisfies Messages<typeof en>;
