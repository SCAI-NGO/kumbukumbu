// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Mabadiliko ya hivi karibuni",
  vaults: "Maghala",
  allVaults: "Maghala yote",
  changes: "Mabadiliko",
  things: "mabadiliko",
  empty: "Hakuna kilichobadilika hapa hivi karibuni.",
  loading: "Inapakia …",
  findByFlag: "Tafuta kwa bendera",
  clear: "Safisha",
  groups: {
    today: "Leo",
    yesterday: "Jana",
    lastWeek: "Wiki iliyopita",
    lastMonth: "Mwezi uliopita",
    older: "Za zamani zaidi",
  },
} satisfies Messages<typeof en>;
