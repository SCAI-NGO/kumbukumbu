// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Споделено с Kumbu²",
  goesTo: "Споделеното отива в",
  note: "Бележка",
  inbox: "Inbox",
  choose: "Избор на друга бележка…",
  newNote: "Нова бележка…",
  back: "Назад",
  name: "Име",
  folder: "Папка",
  topLevel: "{{vault}} (първо ниво)",
  useName: "Използване на това име",
  exists: "Вече има бележка с име {{name}}.",
  badName: "Името не може да бъде празно или да съдържа /.",
  empty: "Тук няма бележки.",
  saveTo: "Запазване в {{vault}} › {{note}}",
  retry: "Опитай отново",
  discard: "Отхвърляне",
  saved: "Запазено в {{vault}} › {{name}}",
  open: "Отваряне",
  nothing: "Нищо не чака да бъде запазено. Споделете текст, връзка или файл с Kumbu² от друго приложение: на Android, както и в Chrome или Edge на компютър, след като Kumbu² е инсталиран като приложение.",
  noVault: "Няма хранилище, в което можете да пишете, за да запазите това.",
  full: "Споделеното не беше запазено: на това устройство могат да чакат най-много {{count}} споделяния и общо {{size}}. Запазете или отхвърлете чакащото, след това го споделете отново.",
} satisfies Messages<typeof en>;
