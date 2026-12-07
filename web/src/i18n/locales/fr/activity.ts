// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Vous", others: "Autres personnes", agents: "Agents" },
  chart: {
    legend: "Légende",
    summary: "{{day}} : {{counts}}",
    count: "{{series}} {{n}}",
    days: "Écritures par jour. Les touches fléchées passent d’un jour à l’autre.",
  },
  page: {
    offline: "Le graphique d’activité a besoin d’une connexion au serveur.",
    intro_one: "Notes et fichiers écrits par jour, sur {{n}} jour. Une note compte une fois par séance d’écriture, quel que soit le nombre d’enregistrements.",
    intro_many: "Notes et fichiers écrits par jour, sur les {{n}} derniers jours. Une note compte une fois par séance d’écriture, quel que soit le nombre d’enregistrements.",
    intro_other: "Notes et fichiers écrits par jour, sur les {{n}} derniers jours. Une note compte une fois par séance d’écriture, quel que soit le nombre d’enregistrements.",
    vaults: "Coffres",
    allVaults: "Tous les coffres",
    quiet: "Rien d’écrit sur cette période. Les écritures sont comptées à partir de Kumbu² 0.9.0.",
  },
} satisfies Messages<typeof en>;
