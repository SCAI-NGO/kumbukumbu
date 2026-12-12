// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Ajouter des articles",
    search: "Rechercher sur Wikipédia ou coller un lien",
    languages: "Vos langues Wikipédia : {{names}}",
    direct: "Ajouté tel que vous l'avez donné",
    meanings: "Plusieurs sens : les afficher",
    already: "Déjà dans <note>{{path}}</note>",
    add_one: "Ajouter {{n}} article",
    add_many: "Ajouter {{n}} d'articles",
    add_other: "Ajouter {{n}} articles",
    added: "Ajouté comme <note>{{path}}</note>",
    none: "Rien trouvé sur Wikipédia dans vos langues.",
    into: "Dans {{folder}}",
    selected: "Sélection",
    outcomes: "Ce qu'il en est",
    tooMany: "{{max}} au plus à la fois.",
  },
  article: {
    label: "Article de Wikipédia",
    source: "Wikipédia",
    language: "Langue affichée",
    asOf: "au {{date}}",
    licence: "CC BY-SA",
    newer: "Plus récent sur Wikipédia : {{names}}",
    gained: "désormais aussi en {{names}}",
    update: "Mettre à jour",
    updated: "Mis à jour.",
    writeAbout: "Écrire à ce sujet",
    open: "Ouvrir sur Wikipédia",
    notEdited: "Les articles de Wikipédia ne se modifient pas ici.",
    attribution: "De Wikipédia, « {{title}} », CC BY-SA 4.0 · <site>original</site>",
  },
  languages: {
    title: "Langues Wikipédia",
    lead: "Les articles s'affichent dans la première de vos langues qu'ils ont. Votre choix vaut sur tous vos appareils.",
    find: "Trouver une langue",
    chosen: "Vos langues, dans l'ordre",
    others: "Autres langues",
    up: "Monter {{name}}",
    down: "Descendre {{name}}",
    limit: "Choisissez de 1 à {{max}} langues.",
    position: "{{name}}, {{at}} sur {{total}}",
  },
} satisfies Messages<typeof en>;
