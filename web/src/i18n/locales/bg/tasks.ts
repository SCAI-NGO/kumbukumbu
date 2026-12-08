// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Задачи",
    things: "задачи",
    loading: "Чета задачите ви…",
    needsConnection: "Задачите ви се четат на сървъра. Ще се покажат отново, щом сте онлайн.",
    empty: "Няма отворени задачи. Тук се показва всеки ред в бележка като „- [ ] Да се обадя в банката“.",
    emptyVault: "Няма отворени задачи в {{vault}}.",
    vaults: "Хранилища",
    allVaults: "Всички хранилища",
    noDate_one: "Без дата · {{count}}",
    noDate_other: "Без дата · {{count}}",
    ticked: "Готово: {{title}}",
  },
  groups: { overdue: "Просрочени", today: "Днес", week: "Следващите 7 дни", later: "По-късно", noDate: "Без дата" },
  meta: {
    due: "срок {{day}}",
    scheduled: "планирана за {{day}}",
    starts: "начало {{day}}",
    repeats: "повтаря се {{rule}}",
    priority: { highest: "най-висок приоритет", high: "висок приоритет", medium: "среден приоритет", low: "нисък приоритет", lowest: "най-нисък приоритет" },
  },
  day: { label: "Задачи" },
  whatsOn: { title: "Задачи", all: "Всички задачи" },
} satisfies Messages<typeof en>;
