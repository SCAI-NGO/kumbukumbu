// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Очаква Вас",
    discovered: "✦ Открито за Вас",
    forReference: "За справка",
  },
  types: {
    conflict: "Конфликт при синхронизиране",
    discovery: "Откритие",
    question: "Въпрос",
    warning: "Предупреждение",
    answer: "Отговор",
    comment: "Коментар",
  },
  noTitle: "(без заглавие)",
  rows: {
    conflictMeta: "{{folder}} · конфликтно копие {{date}}",
    openBoth: "Отваряне на двете",
    discoveryMeta: "в {{note}} · {{folder}}",
    new: "ново",
    open: "отворено",
    askItem: "Питане на агент…",
    mentionsYou: "Споменава те",
  },
  ask: {
    merge: "Слей конфликтното копие {{path}} с {{original}}, след това изтрий копието.",
    answer: "Отговори на отворения въпрос в {{path}} на ред {{line}} с умението answer-questions.",
    title: "Питане на агент",
    lead: "Поставете това в агента, с когото работите. Той чете и пише бележката чрез Kumbu².",
    request: "Заявка",
  },
  page: {
    offline: "Акцентите изискват връзка. Ще се върнат, когато сте отново онлайн.",
    loading: "Зареждане…",
    title: "Акценти",
    things: "акценти",
    empty: "Нищо не Ви очаква.",
    discoveredHint: "връзки, които бележките Ви предполагат, но никога не казват",
    openOnly: "Само отворените",
    more_one: "Още {{n}} не е показан.",
    more_other: "Още {{n}} не са показани.",
    near: "Тези редове приличат на акцентен блок, но им липсва „>“",
    notCallouts: "Не са акцентни блокове",
    nearMeta: "{{note}} · {{folder}} · ред {{line}}",
  },
} satisfies Messages<typeof en>;
