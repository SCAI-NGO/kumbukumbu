// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Кой какво е писал",
  needsConnection: "„Кой какво е писал“ изисква връзка. Ще се върне, когато сте отново онлайн.",
  loading: "Зареждане…",
  empty: "Тази бележка е празна: никой още не е писал в нея.",
  sections: "Раздели",
  writers: "Автори",
  writersOf: "Автори на {{title}}",
  device: "Устройство с Obsidian",
  agent: "агент",
  legend: {
    firstBy_one: "{{n}} раздел от {{name}}",
    firstBy_other: "{{n}} раздела от {{name}}",
    by: "{{n}} от {{name}}",
    firstBefore_one: "{{n}} раздел отпреди {{day}}",
    firstBefore_other: "{{n}} раздела отпреди {{day}}",
    before: "{{n}} отпреди {{day}}",
  },
  dropped: "Записът кой е написал всеки ред започна отначало на {{when}}, след повече от {{max}} смени на автора; редовете отпреди това са по-стари.",
  since: "Kumbu² записва кой е написал всеки ред от версия 0.6.0 нататък; редовете отпреди {{when}} са по-стари от това, което пази историята на бележката.",
  before: "Преди {{when}}",
  andOthers: "{{name}} и други",
  count: {
    before_one: "Преди {{when}}, {{n}} ред",
    before_other: "Преди {{when}}, {{n}} реда",
    by_one: "{{name}}, {{n}} ред, <when></when>",
    by_other: "{{name}}, {{n}} реда, <when></when>",
  },
} satisfies Messages<typeof en>;
