// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Добави статии",
    search: "Търсене в Уикипедия или поставяне на връзка",
    languages: "Вашите езици в Уикипедия: {{names}}",
    direct: "Добавя се както сте го дали",
    meanings: "Няколко значения: покажи ги",
    already: "Вече е в <note>{{path}}</note>",
    add_one: "Добави {{n}} статия",
    add_other: "Добави {{n}} статии",
    added: "Добавена като <note>{{path}}</note>",
    none: "Нищо не е намерено в Уикипедия на вашите езици.",
    into: "В {{folder}}",
    selected: "Избрани",
    outcomes: "Какво стана с тях",
    tooMany: "Най-много {{max}} наведнъж.",
  },
  article: {
    label: "Статия от Уикипедия",
    source: "Уикипедия",
    language: "Показан език",
    asOf: "към {{date}}",
    licence: "CC BY-SA",
    newer: "По-ново в Уикипедия: {{names}}",
    gained: "вече и на {{names}}",
    update: "Обнови",
    updated: "Обновено.",
    writeAbout: "Пиши за това",
    open: "Отвори в Уикипедия",
    notEdited: "Статиите от Уикипедия не се редактират тук.",
    attribution: "От Уикипедия, „{{title}}“, CC BY-SA 4.0 · <site>оригинал</site>",
    tooMany: "Вече има 99 бележки за {{name}}; преименувай една и опитай отново.",
  },
  languages: {
    title: "Езици в Уикипедия",
    lead: "Статиите се показват на първия от вашите езици, на който ги има. Изборът ви важи на всяко устройство.",
    find: "Намери език",
    chosen: "Вашите езици, по ред",
    others: "Още езици",
    up: "Премести {{name}} нагоре",
    down: "Премести {{name}} надолу",
    limit: "Изберете от 1 до {{max}} езика.",
    position: "{{name}}, {{at}} от {{total}}",
  },
} satisfies Messages<typeof en>;
