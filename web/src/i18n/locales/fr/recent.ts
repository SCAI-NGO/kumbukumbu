// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Modifications récentes",
  vaults: "Coffres",
  allVaults: "Tous les coffres",
  changes: "Modifications",
  things: "modifications",
  empty: "Rien n’a changé ici récemment.",
  loading: "Chargement…",
  findByFlag: "Trouver par drapeau",
  clear: "Effacer",
  groups: {
    today: "Aujourd’hui",
    yesterday: "Hier",
    lastWeek: "La semaine dernière",
    lastMonth: "Le mois dernier",
    older: "Plus anciennes",
  },
} satisfies Messages<typeof en>;
