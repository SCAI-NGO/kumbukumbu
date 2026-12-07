// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Граф",
  close: "Затваряне на графа",
  options: "Настройки на графа",
  depth: "Дълбочина",
  depthOf: "Дълбочина {{depth}}",
  more: "Настройки",
  list: "Списък",
  fit: "Побиране",
  sizeBy: "Размер според",
  sizes: { links: "Връзки", backlinks: "Обратни връзки", length: "Дължина" },
  toggles: { days: "Дневни бележки", attachments: "Прикачени файлове", ghosts: "Призраци", preview: "Преглед", suggestions: "Предложения" },
  needsConnection: "Графът изисква връзка. Ще се върне, когато сте отново онлайн.",
  couldNotDraw: "Графът не можа да бъде начертан.",
  drawing: "Графът се чертае…",
  noLinks: "Все още няма връзки",
  neighbours: "Съседи",
  ghostInList: "{{title}}<dim>, все още няма бележка</dim>",
  other: {
    otherVault: "Другият панел: в друго хранилище",
    notConnected: "Другият панел: не е свързан",
    farther: "Другият панел: на повече от {{n}} стъпки",
    steps_one: "Другият панел: на {{n}} стъпка",
    steps_other: "Другият панел: на {{n}} стъпки",
  },
  similarity: {
    busy: "Сходството не е измерено: сървърът е зает. Опитайте отново след малко.",
    preparing: "Сходството още не е измерено: семантичното търсене се подготвя",
    notMeasured: "Сходството не е измерено",
    notMeasuredBecause: "Сходството не е измерено: {{reason}}",
    measured_one: "Сходството е измерено за {{measured}} от {{links}} връзка",
    measured_other: "Сходството е измерено за {{measured}} от {{links}} връзки",
  },
  canvas: {
    graphOf: "Граф на {{title}}",
    ghost: "{{title}}, все още няма бележка",
    node_one: "{{title}}, {{in}} входяща връзка, {{out}} изходящи",
    node_other: "{{title}}, {{in}} входящи връзки, {{out}} изходящи",
    query_one: "{{title}}, заявка, {{in}} входяща връзка, {{out}} изходящи",
    query_other: "{{title}}, заявка, {{in}} входящи връзки, {{out}} изходящи",
    suggested: "Предложена връзка: {{title}}",
  },
  preview: {
    noNote: "Все още няма бележка",
    changed: "променена {{ago}}",
  },
  card: {
    openBeside: "Отваряне отстрани",
  },
  suggestion: {
    hidden: "Скрито: няма да се предлага отново",
    similar: "Сходно по смисъл, не е свързано",
    addLink: "Добавяне на връзка",
    notRelated: "Не е свързано",
  },
} satisfies Messages<typeof en>;
