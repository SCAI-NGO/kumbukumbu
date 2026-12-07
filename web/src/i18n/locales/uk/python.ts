// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python зупинено: змінні втрачено.",
    unavailable: {
      off: "Python тут недоступний: його вимкнено на цьому сервері.",
      browser: "Python тут недоступний: цей браузер не може його запустити.",
    },
    unavailableBecause: "Python тут недоступний: {{reason}}",
    failed: "Помилка",
    failedWith: "Помилка: {{name}}",
    running: "Виконується",
    waiting: "Очікування",
    loading: "Завантаження Python…",
    stoppedShort: "Зупинено",
    finished: "Завершено за {{seconds}} с",
    stop: "Зупинити",
    run: "Запустити",
    restart: "Перезапустити",
    preview: "<strong>Попередня версія.</strong> Python працює у вашому браузері. <feedback>Розкажіть, що вам потрібно</feedback>",
    waitingBefore: "Очікування попереднього блоку…",
    loadingOnce: "Завантаження Python (30 МБ, одноразово)…",
    runningFor: "Виконується… {{seconds}} с",
    took: "{{seconds}} с",
  },
  block: {
    label: "Блок Python {{number}}",
    keepFailed: "Не вдалося зберегти вивід. Спробуйте знову.",
    keep: "Зберегти вивід",
    clear: "Очистити",
    kept: "Вивід збережено під блоком.",
    conflict: "Змінено в іншому місці — показано новішу версію; натисніть ще раз.",
    code: "Код",
    ran: "Запущено {{time}}",
    keptOutput: "Збережений вивід",
    keptRan: "запущено {{time}}",
  },
  output: {
    label: "Вивід блоку",
    caption_one: "Таблиця {{number}} блоку, {{n}} рядок",
    caption_few: "Таблиця {{number}} блоку, {{n}} рядки",
    caption_many: "Таблиця {{number}} блоку, {{n}} рядків",
    caption_other: "Таблиця {{number}} блоку, {{n}} рядка",
    showingRows: "Показано рядків: {{rows}} з {{totalRows}}",
    showingColumns: "Показано стовпців: {{columns}} з {{totalColumns}}",
    showingBoth: "Показано рядків: {{rows}} з {{totalRows}}, стовпців: {{columns}} з {{totalColumns}}",
  },
  editor: {
    label: "Код Python",
  },
} satisfies Messages<typeof en>;
