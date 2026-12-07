// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Letzte Änderungen",
  vaults: "Vaults",
  allVaults: "Alle Vaults",
  changes: "Änderungen",
  things: "Änderungen",
  empty: "Hier hat sich in letzter Zeit nichts geändert.",
  loading: "Wird geladen …",
  findByFlag: "Nach Markierung suchen",
  clear: "Zurücksetzen",
  groups: {
    today: "Heute",
    yesterday: "Gestern",
    lastWeek: "Letzte Woche",
    lastMonth: "Letzter Monat",
    older: "Älter",
  },
} satisfies Messages<typeof en>;
