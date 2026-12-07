// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Потребує вашої уваги",
    discovered: "✦ Знайдено для вас",
    forReference: "Для довідки",
  },
  types: {
    conflict: "Конфлікт синхронізації",
    discovery: "Відкриття",
    question: "Запитання",
    warning: "Попередження",
    answer: "Відповідь",
    comment: "Коментар",
  },
  noTitle: "(без назви)",
  rows: {
    conflictMeta: "{{folder}} · конфліктна копія {{date}}",
    openBoth: "Відкрити обидві",
    discoveryMeta: "у {{note}} · {{folder}}",
    new: "нове",
    open: "відкрите",
    askItem: "Попросити агента…",
    mentionsYou: "Згадує тебе",
  },
  ask: {
    merge: "Об’єднай конфліктну копію {{path}} з {{original}}, а потім видали копію.",
    answer: "Дай відповідь на відкрите запитання в {{path}} у рядку {{line}} за допомогою навички answer-questions.",
    title: "Попросити агента",
    lead: "Вставте це в агента, з яким ви працюєте. Він читає й записує нотатку через Kumbu².",
    request: "Запит",
  },
  page: {
    offline: "Для виносок потрібне з’єднання. Вони повернуться разом із ним.",
    loading: "Завантаження…",
    title: "Виноски",
    things: "виноски",
    empty: "На вас нічого не чекає.",
    discoveredHint: "зв’язки, які ваші нотатки мають на увазі, але ніде не називають",
    openOnly: "Лише відкриті",
    more_one: "Ще {{n}} не показано.",
    more_few: "Ще {{n}} не показано.",
    more_many: "Ще {{n}} не показано.",
    more_other: "Ще {{n}} не показано.",
    near: "Ці рядки схожі на виноску, але в них бракує «>»",
    notCallouts: "Не виноски",
    nearMeta: "{{note}} · {{folder}} · рядок {{line}}",
  },
} satisfies Messages<typeof en>;
