// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} не розпізнано; пишіть $<name> для іменованої групи, $1 для нумерованої, $& для всього збігу, $$ для знака долара",
  bar: {
    label: "Пошук у нотатці",
    find: "Знайти",
    noMatches: "Збігів немає",
    atOf: "{{at}} з {{total}}",
    atOfMore: "{{at}} з {{total}}+",
    replaced_one: "Замінено {{count}}. {{status}}",
    replaced_few: "Замінено {{count}}. {{status}}",
    replaced_many: "Замінено {{count}}. {{status}}",
    replaced_other: "Замінено {{count}}. {{status}}",
    matches: "Збіги",
    previous: "Попередній збіг",
    next: "Наступний збіг",
    close: "Закрити пошук",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Враховувати регістр",
    wholeWord: "Ціле слово",
    regex: "Регулярний вираз",
    replace: "Замінити",
    replaceWith: "Замінити на",
    replaceAll: "Замінити все",
  },
} satisfies Messages<typeof en>;
