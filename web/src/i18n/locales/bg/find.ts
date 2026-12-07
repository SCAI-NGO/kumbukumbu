// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} не е разпознато; пишете $<name> за именувана група, $1 за номерирана, $& за цялото съвпадение, $$ за знак за долар",
  bar: {
    label: "Търсене в бележката",
    find: "Търсене",
    noMatches: "Няма съвпадения",
    atOf: "{{at}} от {{total}}",
    atOfMore: "{{at}} от {{total}}+",
    replaced_one: "Заменено: 1. {{status}}",
    replaced_other: "Заменени: {{count}}. {{status}}",
    matches: "Съвпадения",
    previous: "Предишно съвпадение",
    next: "Следващо съвпадение",
    close: "Затваряне на търсенето",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Главни/малки букви",
    wholeWord: "Цяла дума",
    regex: "Регулярен израз",
    replace: "Замяна",
    replaceWith: "Замяна с",
    replaceAll: "Замяна на всички",
  },
} satisfies Messages<typeof en>;
