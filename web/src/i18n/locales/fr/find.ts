// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} n’est pas compris ; écrivez $<name> pour un groupe nommé, $1 pour un groupe numéroté, $& pour toute l’occurrence, $$ pour un signe dollar",
  bar: {
    label: "Rechercher dans la note",
    find: "Rechercher",
    noMatches: "Aucune occurrence",
    atOf: "{{at}} sur {{total}}",
    atOfMore: "{{at}} sur {{total}}+",
    replaced_one: "{{count}} remplacement. {{status}}",
    replaced_many: "{{count}} remplacements. {{status}}",
    replaced_other: "{{count}} remplacements. {{status}}",
    matches: "Occurrences",
    previous: "Occurrence précédente",
    next: "Occurrence suivante",
    close: "Fermer la recherche",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Respecter la casse",
    wholeWord: "Mot entier",
    regex: "Expression régulière",
    replace: "Remplacer",
    replaceWith: "Remplacer par",
    replaceAll: "Tout remplacer",
  },
} satisfies Messages<typeof en>;
