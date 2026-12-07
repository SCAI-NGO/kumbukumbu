// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Застосовується одразу. Зберігається лише на цьому пристрої.",
  language: {
    title: "Мова",
    label: "Мова Kumbu²",
    browser: "Мова браузера ({{language}})",
    notes: "Ваші нотатки залишаються такими, якими ви їх написали. Повідомлення сервера, як-от помилки, англійською.",
  },
  theme: {
    title: "Тема",
    mode: "Режим",
    followSystem: "Як у системі",
    dark: "Темний",
    light: "Світлий",
    whichSlot: "Яку тему вибрати",
    atNight: "Уночі",
    byDay: "Удень",
    atNightGrid: "Тема вночі",
    byDayGrid: "Тема вдень",
    darkGrid: "Темні теми",
    lightGrid: "Світлі теми",
  },
  textSize: {
    title: "Розмір тексту",
    zoom: "Інтерфейс",
    reader: "Режим читання",
    write: "Режим письма",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Швидка бура лисиця читає в розмірі, який ви тут виберете.",
    writeSample: "## Режим письма, у **Markdown**",
    reset: "Повернути типові значення",
  },
} satisfies Messages<typeof en>;
