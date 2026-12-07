// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Флаг",
  none: "Без флаг",
  label: {
    red: "Червен",
    green: "Зелен",
    blue: "Син",
    purple: "Лилав",
    yellow: "Жълт",
    white: "Бял",
    done: "Готово",
    important: "Важно",
  },
  name: {
    red: "Червен флаг",
    green: "Зелен флаг",
    blue: "Син флаг",
    purple: "Лилав флаг",
    yellow: "Жълт флаг",
    white: "Бял флаг",
    done: "Готово",
    important: "Важно",
  },
  chips: {
    label: "Търсене по флаг",
    any: "Всеки флаг",
  },
  line: {
    change: "Смяна на флага",
  },
  menu: {
    inText: "Този флаг е записан в текста на бележката ({{tag}}); сменете го там.",
    readOnly: "Можете само да четете тази бележка.",
  },
  tick: {
    question: "Да се отбележи ли като изпълнено и в календара?",
    justFlag: "Само флагът",
    markDone: "Отбелязване като изпълнено",
  },
  written: {
    label: "Флагът е сменен",
    removed: "Флагът е премахнат",
    ticked: "Отметнато",
    tickedAndDone: "Отметнато и отбелязано като изпълнено",
    important: "Отбелязано като важно",
    flagged: "Отбелязано с {{flag}}",
  },
} satisfies Messages<typeof en>;
