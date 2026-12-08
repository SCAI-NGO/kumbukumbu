// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Notes avec le tag #{{tag}}",
  },
  rename: {
    action: "Renommer #{{tag}}…",
    button: "Renommer le tag…",
    title: "Renommer #{{tag}}",
    inVault: "Dans le coffre {{vault}} : chaque #{{tag}} et chaque tag imbriqué sous lui, dans le texte et dans le frontmatter.",
    newName: "Nouveau nom",
    invalid: "Un tag se compose de lettres, de chiffres, de _, - et / sans espaces, et pas seulement de chiffres.",
    same: "C’est déjà son nom ; rien ne changerait.",
    merges: "#{{tag}} existe déjà : les deux n’en feront plus qu’un.",
    looking: "Recherche des lignes qui changent…",
    none: "Aucune note de {{vault}} ne porte #{{tag}}.",
    tags_one: "{{count}} tag",
    tags_many: "{{count}} tags",
    tags_other: "{{count}} tags",
    found_one: "{{tags}} dans {{count}} note",
    found_many: "{{tags}} dans {{count}} notes",
    found_other: "{{tags}} dans {{count}} notes",
    notes: "Lignes modifiées",
    lineBecomes: "Ligne {{line}} : « {{before}} » devient « {{after}} »",
    lineGoes: "Ligne {{line}} : « {{before}} » disparaît, la liste contient déjà le tag",
    leftOut: "Laissées telles quelles :",
    reason: {
      structural: "seules les personnes qui peuvent gérer le coffre modifient son tableau",
      frontmatter: "son frontmatter écrit les tags d’une façon qui ne peut pas être modifiée sans risque ; modifiez-les à la main",
    },
    submit: "Renommer",
    renamed_one: "{{renamed}} renommé(s) dans {{count}} note",
    renamed_many: "{{renamed}} renommés dans {{count}} notes",
    renamed_other: "{{renamed}} renommés dans {{count}} notes",
    changedSince: "Rien n’a été renommé : des notes ont changé depuis l’aperçu ({{notes}}). Voici à nouveau l’aperçu.",
    expired: "Rien n’a été renommé : l’aperçu avait expiré ou avait déjà été utilisé. Voici à nouveau l’aperçu.",
    failed: "{{error}} Voici à nouveau l’aperçu.",
  },
} satisfies Messages<typeof en>;
