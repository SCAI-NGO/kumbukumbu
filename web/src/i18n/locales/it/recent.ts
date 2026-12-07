// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Modifiche recenti",
  vaults: "Vault",
  allVaults: "Tutti i vault",
  changes: "Modifiche",
  things: "modifiche",
  empty: "Qui non è cambiato nulla di recente.",
  loading: "Caricamento…",
  findByFlag: "Trova per bandierina",
  clear: "Cancella",
  groups: {
    today: "Oggi",
    yesterday: "Ieri",
    lastWeek: "La settimana scorsa",
    lastMonth: "Il mese scorso",
    older: "Meno recenti",
  },
} satisfies Messages<typeof en>;
