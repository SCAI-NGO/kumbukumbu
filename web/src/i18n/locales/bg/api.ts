// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Нужна е паролата Ви, затова нищо не беше направено.",
    unreachable: "В момента сървърът е недостъпен. Опитайте отново след малко.",
    unexpected: "Нещо се обърка. Опитайте отново.",
    server: "Нещо се обърка на сървъра. Опитайте отново след малко.",
    fault: "Нещо се обърка на сървъра (грешка {{fault}}). Опитайте отново; ако се повтаря, съобщете този номер на грешката на администратора си.",
  },
  storage: {
    free: "Изпразнете кошчето или помолете администратора за повече място.",
    freeWithArchive: "Изпразнете кошчето или архива, или помолете администратора за повече място.",
    full: "Мястото Ви за съхранение е запълнено. {{free}}",
    fullOf: "Мястото Ви за съхранение е запълнено ({{limit}}). {{free}}",
  },
  writer: {
    you: "Вие",
    device: "Вие в Obsidian ({{device}})",
    agent: "Агент {{writer}}",
    agentOfAnother: "Агент на друг потребител",
    agentOfFormer: "Агент на бивш член",
  },
  counts: {
    changed_one: "{{count}} променен",
    changed_other: "{{count}} променени",
    added_one: "{{count}} добавен",
    added_other: "{{count}} добавени",
    renamed_one: "{{count}} преименуван",
    renamed_other: "{{count}} преименувани",
    deleted_one: "{{count}} изтрит",
    deleted_other: "{{count}} изтрити",
    restored_one: "{{count}} възстановен",
    restored_other: "{{count}} възстановени",
    folders_one: "{{count}} папка",
    folders_other: "{{count}} папки",
  },
  publications: {
    changed: "Нещо се промени в хранилището: проверете списъка отново.",
  },
  refusal: {
    closing: "{{vault}} е само за четене: собственикът му изтри акаунта си и то се закрива.",
    ownerInactive: "{{vault}} е само за четене, докато акаунтът на собственика му е деактивиран.",
    readOnly: "Можете само да четете {{vault}}.",
    structural: "Само тези, които могат да поддържат {{vault}}, могат да променят колоните на таблото му.",
    protected: "{{name}} е само за четене.",
  },
  protection: {
    readOnly: "Само за четене",
    byYou: "Само за четене, от вас",
    byOwner: "Само за четене, от собственика",
    vaultByYou: "{{vault}} е само за четене, от вас",
    vaultByOwner: "{{vault}} е само за четене, от собственика",
    marked: "Отбелязано само за четене",
    cleared: "Вече не е само за четене",
    notForAi: {
      label: "Не за ИИ",
      byYou: "Не за ИИ, от вас: скрито от вашите агенти",
      byYouAll: "Не за ИИ, от вас: скрито от всички агенти",
      byOwner: "Не за ИИ, от собственика: скрито от всички агенти",
      hint: "Скриване от агентите: те не го виждат и не го променят",
      marked: "Скрито от агентите",
      cleared: "Агентите отново го виждат",
    },
  },
  owner: {
    gone: "Собственикът",
  },
  duplicate: {
    tooMany: "Вече има 99 копия на {{name}}; преименувайте едно и опитайте отново.",
  },
} satisfies Messages<typeof en>;
