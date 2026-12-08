// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Tâches",
    things: "tâches",
    loading: "Lecture de vos tâches…",
    needsConnection: "Vos tâches sont lues sur le serveur. Elles réapparaîtront dès que vous serez de nouveau en ligne.",
    empty: "Aucune tâche ouverte. Chaque ligne comme « - [ ] Appeler la banque » dans une note apparaît ici.",
    emptyVault: "Aucune tâche ouverte dans {{vault}}.",
    vaults: "Coffres",
    allVaults: "Tous les coffres",
    noDate_one: "Sans date · {{count}}",
    noDate_many: "Sans date · {{count}}",
    noDate_other: "Sans date · {{count}}",
    ticked: "Fait : {{title}}",
  },
  groups: { overdue: "En retard", today: "Aujourd’hui", week: "7 prochains jours", later: "Plus tard", noDate: "Sans date" },
  meta: {
    due: "échéance {{day}}",
    scheduled: "prévue {{day}}",
    starts: "commence {{day}}",
    repeats: "se répète {{rule}}",
    priority: { highest: "priorité maximale", high: "priorité haute", medium: "priorité moyenne", low: "priorité basse", lowest: "priorité minimale" },
  },
  day: { label: "Tâches" },
  whatsOn: { title: "Tâches", all: "Toutes les tâches" },
} satisfies Messages<typeof en>;
