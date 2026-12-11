// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Хто що написав",
  needsConnection: "Для «Хто що написав» потрібне з’єднання. Воно повернеться разом із ним.",
  loading: "Завантаження…",
  empty: "Ця нотатка порожня: у ній ще ніхто нічого не написав.",
  sections: "Розділи",
  writers: "Автори",
  writersOf: "Автори «{{title}}»",
  device: "Пристрій Obsidian",
  agent: "агент",
  legend: {
    firstBy_one: "{{n}} розділ від {{name}}",
    firstBy_few: "{{n}} розділи від {{name}}",
    firstBy_many: "{{n}} розділів від {{name}}",
    firstBy_other: "{{n}} розділу від {{name}}",
    by: "{{n}} від {{name}}",
    firstBefore_one: "{{n}} розділ, старший за {{day}}",
    firstBefore_few: "{{n}} розділи, старші за {{day}}",
    firstBefore_many: "{{n}} розділів, старших за {{day}}",
    firstBefore_other: "{{n}} розділу, старшого за {{day}}",
    before: "{{n}}, старші за {{day}}",
  },
  dropped: "Запис про те, хто написав кожен рядок, почався знову {{when}}, після понад {{max}} змін автора; рядки звідти старші.",
  since: "Kumbu² записує, хто написав кожен рядок, починаючи з версії 0.6.0; рядки, старші за {{when}}, давніші за те, що зберігає історія нотатки.",
  before: "До {{when}}",
  andOthers: "{{name}} та інші",
  count: {
    before_one: "До {{when}}, {{n}} рядок",
    before_few: "До {{when}}, {{n}} рядки",
    before_many: "До {{when}}, {{n}} рядків",
    before_other: "До {{when}}, {{n}} рядка",
    by_one: "{{name}}, {{n}} рядок, <when></when>",
    by_few: "{{name}}, {{n}} рядки, <when></when>",
    by_many: "{{name}}, {{n}} рядків, <when></when>",
    by_other: "{{name}}, {{n}} рядка, <when></when>",
  },
} satisfies Messages<typeof en>;
