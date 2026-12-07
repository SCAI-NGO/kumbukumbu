// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Журнал звернень",
  titleAll: "Журнал звернень, усі сховища",
  needsConnection: "Для журналу звернень потрібне з’єднання. Він повернеться разом із ним.",
  period: "Період",
  days_one: "{{n}} день",
  days_few: "{{n}} дні",
  days_many: "{{n}} днів",
  days_other: "{{n}} дня",
  loading: "Завантаження…",
  none_one: "За останній {{count}} день звернень не було.",
  none_few: "За останні {{n}} дні звернень не було.",
  none_many: "За останні {{n}} днів звернень не було.",
  none_other: "За останні {{n}} дня звернень не було.",
  summaryCaption: "Звернення за людиною, застосунком і джерелом",
  entriesCaption: "Звернення, спершу найновіші",
  columns: {
    fetches: "Звернення",
    person: "Людина",
    app: "Застосунок",
    source: "Джерело",
    last: "Останнє",
    time: "Час",
    status: "Статус",
    size: "Розмір",
    target: "Ціль",
  },
  older: "Показати старіші звернення",
  urlAsIs: "URL подано як є",
  noneCell: "немає",
} satisfies Messages<typeof en>;
