// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Отворени раздели",
  close: "Затваряне на {{title}}",
  place: "Раздели",
  next: "Следващ раздел",
  previous: "Предишен раздел",
  closeTab: "Затваряне на раздела",
  closeOthers: "Затваряне на другите раздели",
  closedGone: "„{{title}}“ беше изтрита, затова разделът ѝ се затвори.",
  closedGoneMany: "Разделите се затвориха: бележките им бяха изтрити.",
} satisfies Messages<typeof en>;
