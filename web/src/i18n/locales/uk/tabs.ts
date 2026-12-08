// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Відкриті вкладки",
  close: "Закрити {{title}}",
  place: "Вкладки",
  next: "Наступна вкладка",
  previous: "Попередня вкладка",
  closeTab: "Закрити вкладку",
  closeOthers: "Закрити інші вкладки",
  closedGone: "«{{title}}» видалено, тож її вкладку закрито.",
  closedGoneMany: "Вкладки закрито: їхні нотатки видалено.",
} satisfies Messages<typeof en>;
