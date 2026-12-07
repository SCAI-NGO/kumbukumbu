// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Конзола",
  needsConnection: "Конзолата изисква връзка. Ще се върне, когато сте отново онлайн.",
  welcome: "Конзола на Kumbu², не bash, и само за четене. Въведете help за командите, help <command> за подробности.",
  output: "Изход на конзолата",
  suggestions: "Предложения",
  commandLine: "Команден ред",
  command: "Команда",
  imageFrom: "Изображение от {{command}}",
  error: "Грешка:",
  hiddenAgain: "(бележка, която отново е скрита)",
  loading: "Зареждане…",
  scheme: "Цветова схема на конзолата",
  schemeIs: "Цветова схема на конзолата: {{scheme}}",
  schemes: { plain: "Обикновена", green: "Зелена", amber: "Кехлибарена" },
} satisfies Messages<typeof en>;
