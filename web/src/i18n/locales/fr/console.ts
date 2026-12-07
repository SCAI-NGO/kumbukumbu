// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Console",
  needsConnection: "La console a besoin d’une connexion. Elle revient dès que vous êtes en ligne.",
  welcome: "Console Kumbu², pas un bash, et en lecture seule. Tapez help pour la liste des commandes, help <command> pour les détails.",
  output: "Sortie de la console",
  suggestions: "Suggestions",
  commandLine: "Ligne de commande",
  command: "Commande",
  imageFrom: "Image de {{command}}",
  error: "Erreur :",
  hiddenAgain: "(une note à nouveau masquée)",
  loading: "Chargement…",
  scheme: "Couleurs de la console",
  schemeIs: "Couleurs de la console : {{scheme}}",
  schemes: { plain: "Sobre", green: "Vert", amber: "Ambre" },
} satisfies Messages<typeof en>;
