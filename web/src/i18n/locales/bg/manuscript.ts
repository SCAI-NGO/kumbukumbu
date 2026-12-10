// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Ръкопис",
  print: "Печат или запазване като PDF…",
  word: "Експортиране като Word…",
  loading: "Бележките се четат…",
  noFolder: "Тази папка вече не съществува.",
  tooMany: "Тази папка съдържа бележки: {{count}}, повече от {{most}}, които един ръкопис събира. Съберете по-малка папка или посочете главите в списък compile:.",
  listTooLong: "Ръкописът събира най-много {{most}} бележки: останалата част от списъка compile: се пропуска.",
  orderTree: "В реда на дървото. Бележка тук със списък compile: в свойствата си задава реда вместо това.",
  orderListed: "В реда на списъка compile: на тази папка.",
  missing: "Не е намерено в тази папка: {{names}}",
  empty: "Тук няма бележки за събиране.",
} satisfies Messages<typeof en>;
