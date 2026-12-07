// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Historique · {{vault}}",
  needsConnection: "L’historique a besoin d’une connexion. Il revient dès que vous êtes en ligne.",
  tabs: {
    changes: "Modifications",
    activity: "Activité",
    checkpoints: "Points de sauvegarde",
    trash: "Corbeille",
    access: "Accès",
    fetchLog: "Journal des récupérations",
  },
  changes: {
    loading: "Chargement…",
    things: "modifications",
    empty: "Rien n’a changé ici récemment.",
  },
  trash: {
    files_one: "{{n}} fichier",
    files_many: "{{n}} fichiers",
    files_other: "{{n}} fichiers",
    removed: "supprimé {{ago}} par {{by}}",
    goneForGood: "définitivement supprimé {{ago}}",
    restore: "Restaurer",
    deleteOne: "Supprimer {{name}} définitivement…",
    lead_one: "Conservé {{n}} jour, puis définitivement supprimé. Restaurer le remet à son emplacement d’origine.",
    lead_many: "Conservé {{n}} jours, puis définitivement supprimé. Restaurer le remet à son emplacement d’origine.",
    lead_other: "Conservé {{n}} jours, puis définitivement supprimé. Restaurer le remet à son emplacement d’origine.",
    restored: "Restauré",
    restoredTo: "<name>{{name}}</name> restauré dans {{place}}.",
    loading: "Chargement de la corbeille…",
    things: "fichiers supprimés",
    empty: "La corbeille est vide.",
    emptyButton: "Vider la corbeille…",
    deleteQuestion: "Supprimer {{name}} définitivement ?",
    emptyQuestion: "Vider la corbeille de {{vault}} ?",
    deleteText: "Il est supprimé définitivement dès maintenant, et non à la fin de son délai dans la corbeille. Son historique disparaît avec lui. Cette action est irréversible.",
    emptyText_one: "{{n}} élément de la corbeille est supprimé définitivement dès maintenant, avec son historique. Cette action est irréversible.",
    emptyText_many: "Les {{n}} éléments de la corbeille sont supprimés définitivement dès maintenant, avec leur historique. Cette action est irréversible.",
    emptyText_other: "Les {{n}} éléments de la corbeille sont supprimés définitivement dès maintenant, avec leur historique. Cette action est irréversible.",
    deletePermanently: "Supprimer définitivement",
    emptyAction: "Vider la corbeille",
  },
} satisfies Messages<typeof en>;
