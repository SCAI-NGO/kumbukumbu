// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} non è comprensibile; scrivi $<name> per un gruppo con nome, $1 per uno numerato, $& per l’intera corrispondenza, $$ per il simbolo del dollaro",
  bar: {
    label: "Trova nella nota",
    find: "Trova",
    noMatches: "Nessuna corrispondenza",
    atOf: "{{at}} di {{total}}",
    atOfMore: "{{at}} di {{total}}+",
    replaced_one: "{{count}} sostituzione. {{status}}",
    replaced_many: "{{count}} sostituzioni. {{status}}",
    replaced_other: "{{count}} sostituzioni. {{status}}",
    matches: "Corrispondenze",
    previous: "Corrispondenza precedente",
    next: "Corrispondenza successiva",
    close: "Chiudi la ricerca",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Maiuscole/minuscole",
    wholeWord: "Parola intera",
    regex: "Espressione regolare",
    replace: "Sostituisci",
    replaceWith: "Sostituisci con",
    replaceAll: "Sostituisci tutto",
  },
} satisfies Messages<typeof en>;
