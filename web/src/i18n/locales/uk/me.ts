// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Я", whatsOn: "Що заплановано", tasks: "Завдання", published: "Опубліковане", callouts: "Виноски", proposals: "Зміни агентів", accessHistory: "Історія доступу", activity: "Активність", jobs: "Фонові завдання" },
  access: {
    noLongerShared: "Більше не надано вам у доступ",
    vaults: "Сховища",
    allVaults: "Усі сховища",
    titleAll: "Історія доступу",
    title: "Доступ",
    things: "події",
    empty: "Тут з’являється, хто приєднується до {{vault}}, залишає його чи змінює роль.",
    emptyAll: "Тут з’являється, хто приєднується до спільного сховища, залишає його чи змінює роль.",
  },
} satisfies Messages<typeof en>;
