// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Прилага се веднага. Пази се само на това устройство.",
  language: {
    title: "Език",
    label: "Език на Kumbu²",
    browser: "Езикът на браузъра ({{language}})",
    notes: "Бележките Ви остават такива, каквито сте ги написали. Съобщенията от сървъра, например грешките, са на английски.",
  },
  theme: {
    title: "Тема",
    mode: "Режим",
    followSystem: "Като системата",
    dark: "Тъмен",
    light: "Светъл",
    whichSlot: "Коя тема да изберете",
    atNight: "През нощта",
    byDay: "През деня",
    atNightGrid: "Тема през нощта",
    byDayGrid: "Тема през деня",
    darkGrid: "Тъмни теми",
    lightGrid: "Светли теми",
  },
  textSize: {
    title: "Размер на текста",
    zoom: "Интерфейс",
    reader: "Режим на четене",
    write: "Режим на писане",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Бързата кафява лисица чете в размера, който изберете тук.",
    writeSample: "## Режим на писане, в **Markdown**",
    reset: "Връщане към стандартните",
  },
} satisfies Messages<typeof en>;
