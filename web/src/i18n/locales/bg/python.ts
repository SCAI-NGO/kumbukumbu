// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python беше спрян: променливите са изгубени.",
    unavailable: {
      off: "Python не е наличен тук: изключен е на този сървър.",
      browser: "Python не е наличен тук: този браузър не може да го изпълнява.",
    },
    unavailableBecause: "Python не е наличен тук: {{reason}}",
    failed: "Неуспех",
    failedWith: "Неуспех: {{name}}",
    running: "Изпълнява се",
    waiting: "Изчакване",
    loading: "Python се зарежда…",
    stoppedShort: "Спрян",
    finished: "Завършено за {{seconds}} s",
    stop: "Спиране",
    run: "Изпълнение",
    restart: "Рестартиране",
    preview: "<strong>Предварителна версия.</strong> Python работи в браузъра Ви. <feedback>Кажете ни от какво имате нужда</feedback>",
    waitingBefore: "Изчаква се предишният блок…",
    loadingOnce: "Python се зарежда (30 MB, еднократно)…",
    runningFor: "Изпълнява се… {{seconds}} s",
    took: "{{seconds}} s",
  },
  block: {
    label: "Python блок {{number}}",
    keepFailed: "Резултатът не можа да бъде запазен. Опитайте отново.",
    keep: "Запазване на резултата",
    clear: "Изчистване",
    kept: "Резултатът е запазен под блока.",
    conflict: "Променено другаде – показва се по-новата версия; натиснете отново.",
    code: "Код",
    ran: "Изпълнен {{time}}",
    keptOutput: "Запазен резултат",
    keptRan: "изпълнен {{time}}",
  },
  output: {
    label: "Резултат от блока",
    caption_one: "Таблица {{number}} от блока, {{n}} ред",
    caption_other: "Таблица {{number}} от блока, {{n}} реда",
    showingRows: "Показани са {{rows}} от {{totalRows}} реда",
    showingColumns: "Показани са {{columns}} от {{totalColumns}} колони",
    showingBoth: "Показани са {{rows}} от {{totalRows}} реда и {{columns}} от {{totalColumns}} колони",
  },
  editor: {
    label: "Python код",
  },
} satisfies Messages<typeof en>;
