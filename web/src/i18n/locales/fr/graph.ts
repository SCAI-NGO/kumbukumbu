// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Graphe",
  close: "Fermer le graphe",
  options: "Options du graphe",
  depth: "Profondeur",
  depthOf: "Profondeur {{depth}}",
  more: "Options",
  list: "Liste",
  fit: "Ajuster",
  sizeBy: "Taille selon",
  sizes: { links: "Liens", backlinks: "Rétroliens", length: "Longueur" },
  toggles: { days: "Notes quotidiennes", attachments: "Pièces jointes", ghosts: "Fantômes", preview: "Aperçu", suggestions: "Suggestions" },
  needsConnection: "Le graphe a besoin d’une connexion. Il revient dès que vous êtes en ligne.",
  couldNotDraw: "Impossible de dessiner le graphe.",
  drawing: "Dessin du graphe…",
  noLinks: "Aucun lien pour l’instant",
  neighbours: "Voisins",
  ghostInList: "{{title}}<dim>, pas encore de note</dim>",
  other: {
    otherVault: "Autre volet : dans un autre coffre",
    notConnected: "Autre volet : non relié",
    farther: "Autre volet : à plus de {{n}} étapes",
    steps_one: "Autre volet : à {{n}} étape",
    steps_many: "Autre volet : à {{n}} étapes",
    steps_other: "Autre volet : à {{n}} étapes",
  },
  similarity: {
    busy: "Similarité non mesurée : le serveur est occupé. Réessayez dans un instant.",
    preparing: "Similarité pas encore mesurée : la recherche sémantique se prépare",
    notMeasured: "Similarité non mesurée",
    notMeasuredBecause: "Similarité non mesurée : {{reason}}",
    measured_one: "Similarité mesurée pour {{measured}} sur {{links}} lien",
    measured_many: "Similarité mesurée pour {{measured}} sur {{links}} liens",
    measured_other: "Similarité mesurée pour {{measured}} sur {{links}} liens",
  },
  canvas: {
    graphOf: "Graphe de {{title}}",
    ghost: "{{title}}, pas encore de note",
    node_one: "{{title}}, {{in}} lien entrant, {{out}} sortants",
    node_many: "{{title}}, {{in}} liens entrants, {{out}} sortants",
    node_other: "{{title}}, {{in}} liens entrants, {{out}} sortants",
    query_one: "{{title}}, requête, {{in}} lien entrant, {{out}} sortants",
    query_many: "{{title}}, requête, {{in}} liens entrants, {{out}} sortants",
    query_other: "{{title}}, requête, {{in}} liens entrants, {{out}} sortants",
    suggested: "Lien suggéré : {{title}}",
  },
  preview: {
    noNote: "Pas encore de note",
    changed: "modifiée {{ago}}",
  },
  card: {
    openBeside: "Ouvrir à côté",
  },
  suggestion: {
    hidden: "Masquée : ne sera plus suggérée",
    similar: "Sens proche, sans lien",
    addLink: "Ajouter un lien",
    notRelated: "Sans rapport",
  },
} satisfies Messages<typeof en>;
