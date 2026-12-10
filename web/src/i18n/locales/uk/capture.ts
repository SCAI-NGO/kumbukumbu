// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Надіслано в Kumbu²",
  goesTo: "Надіслане потрапляє в",
  save: "Зберегти в {{vault}}",
  retry: "Спробувати ще раз",
  discard: "Відкинути",
  saved: "Збережено в {{vault}} › {{name}}",
  open: "Відкрити",
  nothing: "Нічого не чекає на збереження. Поділіться текстом, посиланням або файлом із Kumbu² з іншого застосунку: на Android, а також у Chrome чи Edge на комп’ютері, коли Kumbu² встановлено як застосунок.",
  noVault: "Немає сховища, у яке ви можете писати, щоб це зберегти.",
  full: "Це надіслане не збережено: на цьому пристрої може чекати щонайбільше {{count}} надсилань і загалом {{size}}. Збережіть або відкиньте те, що чекає, а тоді надішліть ще раз.",
} satisfies Messages<typeof en>;
