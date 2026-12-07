// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python a été arrêté : les variables sont perdues.",
    unavailable: {
      off: "Python n’est pas disponible ici : désactivé sur ce serveur.",
      browser: "Python n’est pas disponible ici : ce navigateur ne peut pas l’exécuter.",
    },
    unavailableBecause: "Python n’est pas disponible ici : {{reason}}",
    failed: "Échec",
    failedWith: "Échec : {{name}}",
    running: "En cours",
    waiting: "En attente",
    loading: "Chargement de Python…",
    stoppedShort: "Arrêté",
    finished: "Terminé en {{seconds}} s",
    stop: "Arrêter",
    run: "Exécuter",
    restart: "Redémarrer",
    preview: "<strong>Aperçu.</strong> Python s’exécute dans votre navigateur. <feedback>Dites-nous ce dont vous avez besoin</feedback>",
    waitingBefore: "En attente du bloc précédent…",
    loadingOnce: "Chargement de Python (30 Mo, une seule fois)…",
    runningFor: "En cours… {{seconds}} s",
    took: "{{seconds}} s",
  },
  block: {
    label: "Bloc Python {{number}}",
    keepFailed: "Impossible de conserver la sortie. Réessayez.",
    keep: "Conserver la sortie",
    clear: "Effacer",
    kept: "Sortie conservée sous le bloc.",
    conflict: "Modifié ailleurs — la version la plus récente est affichée ; touchez à nouveau.",
    code: "Code",
    ran: "Exécuté {{time}}",
    keptOutput: "Sortie conservée",
    keptRan: "exécuté {{time}}",
  },
  output: {
    label: "Sortie du bloc",
    caption_one: "Tableau {{number}} du bloc, {{n}} ligne",
    caption_many: "Tableau {{number}} du bloc, {{n}} lignes",
    caption_other: "Tableau {{number}} du bloc, {{n}} lignes",
    showingRows: "{{rows}} lignes sur {{totalRows}} affichées",
    showingColumns: "{{columns}} colonnes sur {{totalColumns}} affichées",
    showingBoth: "{{rows}} lignes sur {{totalRows}} et {{columns}} colonnes sur {{totalColumns}} affichées",
  },
  editor: {
    label: "Code Python",
  },
} satisfies Messages<typeof en>;
