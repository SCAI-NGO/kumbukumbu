// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Додати статті",
    search: "Шукати у Вікіпедії або вставити посилання",
    languages: "Ваші мови Вікіпедії: {{names}}",
    direct: "Буде додано так, як ви вказали",
    meanings: "Кілька значень: показати",
    already: "Уже в <note>{{path}}</note>",
    add_one: "Додати {{n}} статтю",
    add_few: "Додати {{n}} статті",
    add_many: "Додати {{n}} статей",
    add_other: "Додати {{n}} статті",
    added: "Додано як <note>{{path}}</note>",
    none: "У Вікіпедії вашими мовами нічого не знайдено.",
    into: "До {{folder}}",
    selected: "Вибрані",
    outcomes: "Що з ними сталося",
    tooMany: "Щонайбільше {{max}} за раз.",
  },
  languages: {
    title: "Мови Вікіпедії",
    lead: "Статті показуються першою з ваших мов, якою вони є. Ваш вибір діє на всіх пристроях.",
    find: "Знайти мову",
    chosen: "Ваші мови, по черзі",
    others: "Інші мови",
    up: "Перемістити {{name}} вгору",
    down: "Перемістити {{name}} вниз",
    limit: "Виберіть від 1 до {{max}} мов.",
    position: "{{name}}, {{at}} з {{total}}",
  },
} satisfies Messages<typeof en>;
