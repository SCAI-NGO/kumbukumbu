// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Позначка",
  none: "Без позначки",
  label: {
    red: "Червона",
    green: "Зелена",
    blue: "Синя",
    purple: "Фіолетова",
    yellow: "Жовта",
    white: "Біла",
    done: "Готово",
    important: "Важливо",
  },
  name: {
    red: "Червона позначка",
    green: "Зелена позначка",
    blue: "Синя позначка",
    purple: "Фіолетова позначка",
    yellow: "Жовта позначка",
    white: "Біла позначка",
    done: "Готово",
    important: "Важливо",
  },
  chips: {
    label: "Знайти за позначкою",
    any: "Будь-яка позначка",
  },
  line: {
    change: "Змінити позначку",
  },
  menu: {
    inText: "Цю позначку записано в тексті нотатки ({{tag}}); змініть її там.",
    readOnly: "Ви можете лише читати цю нотатку.",
  },
  tick: {
    question: "Також позначити як виконане в календарі?",
    justFlag: "Лише позначку",
    markDone: "Позначити виконаним",
  },
  written: {
    label: "Позначку змінено",
    removed: "Позначку прибрано",
    ticked: "Відмічено",
    tickedAndDone: "Відмічено й позначено виконаним",
    important: "Позначено як важливе",
    flagged: "Позначено: {{flag}}",
  },
} satisfies Messages<typeof en>;
