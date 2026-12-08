// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Завдання",
    things: "завдання",
    loading: "Читаю ваші завдання…",
    needsConnection: "Ваші завдання читаються на сервері. Вони з’являться знову, щойно ви повернетеся в мережу.",
    empty: "Немає відкритих завдань. Тут з’являється кожен рядок нотатки на кшталт «- [ ] Зателефонувати в банк».",
    emptyVault: "Немає відкритих завдань у {{vault}}.",
    vaults: "Сховища",
    allVaults: "Усі сховища",
    noDate_one: "Без дати · {{count}}",
    noDate_few: "Без дати · {{count}}",
    noDate_many: "Без дати · {{count}}",
    noDate_other: "Без дати · {{count}}",
    ticked: "Виконано: {{title}}",
  },
  groups: { overdue: "Прострочено", today: "Сьогодні", week: "Наступні 7 днів", later: "Пізніше", noDate: "Без дати" },
  meta: {
    due: "термін {{day}}",
    scheduled: "заплановано на {{day}}",
    starts: "початок {{day}}",
    repeats: "повторюється {{rule}}",
    priority: { highest: "найвищий пріоритет", high: "високий пріоритет", medium: "середній пріоритет", low: "низький пріоритет", lowest: "найнижчий пріоритет" },
  },
  day: { label: "Завдання" },
  whatsOn: { title: "Завдання", all: "Усі завдання" },
} satisfies Messages<typeof en>;
