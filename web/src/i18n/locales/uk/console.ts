// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Консоль",
  needsConnection: "Для консолі потрібне з’єднання. Вона повернеться разом із ним.",
  welcome: "Консоль Kumbu² — не bash і лише для читання. Введіть help, щоб побачити команди, help <command> — для подробиць.",
  output: "Вивід консолі",
  suggestions: "Підказки",
  commandLine: "Командний рядок",
  command: "Команда",
  imageFrom: "Зображення з {{command}}",
  error: "Помилка:",
  hiddenAgain: "(нотатка, яку знову приховано)",
  loading: "Завантаження…",
  scheme: "Колірна схема консолі",
  schemeIs: "Колірна схема консолі: {{scheme}}",
  schemes: { plain: "Звичайна", green: "Зелена", amber: "Бурштинова" },
} satisfies Messages<typeof en>;
