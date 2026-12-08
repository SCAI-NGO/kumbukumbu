// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Vous attend",
    discovered: "✦ Découvert pour vous",
    forReference: "Pour référence",
  },
  types: {
    conflict: "Conflit de synchronisation",
    discovery: "Découverte",
    question: "Question",
    warning: "Avertissement",
    answer: "Réponse",
    comment: "Commentaire",
  },
  noTitle: "(sans titre)",
  rows: {
    conflictMeta: "{{folder}} · copie de conflit du {{date}}",
    openBoth: "Ouvrir les deux",
    discoveryMeta: "dans {{note}} · {{folder}}",
    new: "nouvelle",
    open: "ouverte",
    askItem: "Demander à un agent…",
    mentionsYou: "Vous mentionne",
  },
  ask: {
    merge: "Fusionnez la copie de conflit {{path}} dans {{original}}, puis supprimez la copie.",
    answer: "Répondez à la question ouverte de {{path}}, ligne {{line}}, avec le skill answer-questions.",
    title: "Demander à un agent",
    lead: "Collez ceci dans l’agent avec lequel vous travaillez. Il lit et écrit la note via Kumbu².",
    request: "Demande",
  },
  page: {
    offline: "Les encadrés ont besoin d’une connexion. Ils reviennent avec elle.",
    loading: "Chargement…",
    title: "Encadrés",
    things: "encadrés",
    empty: "Rien ne vous attend.",
    discoveredHint: "liens que vos notes impliquent sans jamais les formuler",
    openOnly: "Ouverts seulement",
    more_one: "{{n}} autre non affiché.",
    more_many: "{{n}} autres non affichés.",
    more_other: "{{n}} autres non affichés.",
    near: "Ces lignes ressemblent à un encadré mais n’ont pas de « > »",
    notCallouts: "Pas des encadrés",
    nearMeta: "{{note}} · {{folder}} · ligne {{line}}",
  },
} satisfies Messages<typeof en>;
