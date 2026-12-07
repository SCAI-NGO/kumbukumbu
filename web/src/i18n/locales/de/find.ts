// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} wird nicht verstanden; schreib $<name> für eine benannte Gruppe, $1 für eine nummerierte, $& für den ganzen Treffer, $$ für ein Dollarzeichen",
  bar: {
    label: "In der Notiz suchen",
    find: "Suchen",
    noMatches: "Keine Treffer",
    atOf: "{{at}} von {{total}}",
    atOfMore: "{{at}} von {{total}}+",
    replaced_one: "{{count}} ersetzt. {{status}}",
    replaced_other: "{{count}} ersetzt. {{status}}",
    matches: "Treffer",
    previous: "Vorheriger Treffer",
    next: "Nächster Treffer",
    close: "Suche schließen",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Groß-/Kleinschreibung beachten",
    wholeWord: "Ganzes Wort",
    regex: "Regulärer Ausdruck",
    replace: "Ersetzen",
    replaceWith: "Ersetzen durch",
    replaceAll: "Alle ersetzen",
  },
} satisfies Messages<typeof en>;
