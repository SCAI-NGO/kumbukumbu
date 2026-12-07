// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Останні зміни",
  vaults: "Сховища",
  allVaults: "Усі сховища",
  changes: "Зміни",
  things: "зміни",
  empty: "Тут останнім часом нічого не змінювалося.",
  loading: "Завантаження…",
  findByFlag: "Знайти за позначкою",
  clear: "Очистити",
  groups: {
    today: "Сьогодні",
    yesterday: "Учора",
    lastWeek: "Минулого тижня",
    lastMonth: "Минулого місяця",
    older: "Раніше",
  },
} satisfies Messages<typeof en>;
