// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Journal des récupérations",
  titleAll: "Journal des récupérations, tous les coffres",
  needsConnection: "Le journal des récupérations a besoin d’une connexion. Il revient dès que vous êtes en ligne.",
  period: "Période",
  days_one: "{{n}} jour",
  days_many: "{{n}} jours",
  days_other: "{{n}} jours",
  loading: "Chargement…",
  none_one: "Aucune récupération ces dernières 24 heures.",
  none_many: "Aucune récupération ces {{n}} derniers jours.",
  none_other: "Aucune récupération ces {{n}} derniers jours.",
  summaryCaption: "Récupérations par personne, application et source",
  entriesCaption: "Récupérations, les plus récentes d’abord",
  columns: {
    fetches: "Récupérations",
    person: "Personne",
    app: "Application",
    source: "Source",
    last: "Dernière",
    time: "Heure",
    status: "Statut",
    size: "Taille",
    target: "Cible",
  },
  older: "Afficher les récupérations plus anciennes",
  urlAsIs: "URL donnée telle quelle",
  noneCell: "aucun",
} satisfies Messages<typeof en>;
