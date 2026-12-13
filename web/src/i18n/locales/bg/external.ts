// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Добави от",
    titleOne: "Добави от {{source}}",
    into: "В {{folder}}",
    source: "Източник",
  },
  zotero: {
    search: "Търсете в библиотеката си в Zotero или поставете връзка, ключ или DOI",
    library: "Библиотека",
    myLibrary: "Моята библиотека",
    collection: "Колекция",
    allItems: "Всички записи",
    annotated: "Само с анотации",
    pdf: "PDF",
    noPdf: "Без PDF",
    annotations_one: "{{n}} анотация",
    annotations_other: "{{n}} анотации",
    direct: "Добавя се както сте го дали",
    already: "Вече е в <note>{{path}}</note>",
    joins: "Вече е в <note>{{path}}</note> (добавен от {{name}}): вашите анотации се присъединяват",
    joinsUnnamed: "Вече е в <note>{{path}}</note>: вашите анотации се присъединяват",
    private_one: "{{n}} от вашите анотации е отбелязана като лична в Zotero: тя остава извън този споделен хранилище.",
    private_other: "{{n}} от вашите анотации са отбелязани като лични в Zotero: те остават извън този споделен хранилище.",
    connect: "Първо свържете библиотеката си в Zotero: <settings>Настройки › Zotero</settings>. Всеки запис от Zotero в този хранилище можете да четете и без нея.",
    none: "Нищо в тази библиотека не съвпада.",
    selected: "Избрани",
    add: "Добави записи",
    addN_one: "Добави {{n}} запис",
    addN_other: "Добави {{n}} записа",
    added: "Добавен като <note>{{path}}</note>",
    outcomes: "Какво стана с тях",
    tooMany: "Най-много {{max}} наведнъж.",
  },
  movesNeedConnection: "Изисква връзка: връзките към нея се обновяват на сървъра.",
} satisfies Messages<typeof en>;
