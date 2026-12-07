// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Последни промени",
  vaults: "Хранилища",
  allVaults: "Всички хранилища",
  changes: "Промени",
  things: "промени",
  empty: "Тук напоследък нищо не е променяно.",
  loading: "Зареждане…",
  findByFlag: "Търсене по флаг",
  clear: "Изчистване",
  groups: {
    today: "Днес",
    yesterday: "Вчера",
    lastWeek: "Миналата седмица",
    lastMonth: "Миналия месец",
    older: "По-стари",
  },
} satisfies Messages<typeof en>;
